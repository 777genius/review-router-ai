#!/usr/bin/env node
import { spawn } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import {
  chmod,
  chown,
  copyFile,
  mkdir,
  mkdtemp,
  open,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  reviewFindingsArtifactFileName,
  stringifyReviewFindingsArtifact,
} from "../../domain/review-findings-artifact";
import { createReviewFindingsArtifactFromModelOutput } from "../../domain/review-model-output-artifact";
import { publishReviewFindingsArtifact } from "../../application/use-cases/publish-review-findings-artifact";
import { GitLabReviewPublisher } from "../../infrastructure/gitlab/gitlab-review-publisher";
import { readEncryptedGitLabPublisherCredential } from "../../infrastructure/gitlab/gitlab-encrypted-publisher-credential";
import {
  authorizeGitLabReviewRun,
  fetchGitLabReviewRuntimeConfig,
} from "./gitlab-review-run-authorization";
import { runGitLabManagedReviewProcess } from "./gitlab-managed-review-process";
import {
  gitLabDotCom,
  gitLabDotComBaseUrl,
  gitLabInstance,
  gitLabInstanceFromOperatorApiUrl,
  type GitLabInstance,
} from "@reviewrouter/shared/scm";

type FetchLike = typeof fetch;

type CliStream = {
  write(chunk: string): unknown;
};

type CommandRunner = (input: {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly stdin?: string | undefined;
  readonly timeoutMs: number;
  readonly maxStdoutBytes: number;
  readonly maxStderrBytes: number;
}) => Promise<{ readonly stdout: string; readonly stderr: string }>;

type FileSystem = {
  readonly readFile: typeof readFile;
  readonly writeFile: typeof writeFile;
  readonly mkdir: typeof mkdir;
  readonly mkdtemp: typeof mkdtemp;
  readonly rm: typeof rm;
  readonly chmod: typeof chmod;
  readonly stat: typeof stat;
};

export type GitLabReviewCliInput = {
  readonly argv?: readonly string[] | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly cwd?: string | undefined;
  readonly fetchImpl?: FetchLike | undefined;
  readonly runCommand?: CommandRunner | undefined;
  readonly fs?: Partial<FileSystem> | undefined;
  readonly stdout?: CliStream | undefined;
  readonly stderr?: CliStream | undefined;
  readonly now?: Date | undefined;
  readonly retryDelay?: ((milliseconds: number) => Promise<void>) | undefined;
  readonly runManaged?: typeof runGitLabManagedReviewProcess | undefined;
};

type CliOptions = {
  readonly artifactPath?: string | undefined;
  readonly diffFile?: string | undefined;
  readonly modelOutputFile?: string | undefined;
  readonly skipPublish: boolean;
  readonly help: boolean;
};

type GitLabControlPlaneSessionMetadata = {
  readonly exchanged: true;
  readonly repository: string;
  readonly expiresAt: string;
  readonly publisherAccountId?: string | undefined;
  readonly runnerEnvironment?: string | undefined;
  /** Instance the server verified; GitLab.com when an older server omits it. */
  readonly sourceBaseUrl?: string | undefined;
};

const defaultCodexModel = "gpt-5.5";
const defaultTimeoutMs = 15 * 60 * 1000;
const maxDiffBytes = 2_000_000;

export async function runGitLabReviewCli(
  input: GitLabReviewCliInput = {},
): Promise<void> {
  const argv = input.argv ?? process.argv.slice(2);
  const env = input.env ?? process.env;
  const cwd = input.cwd ?? process.cwd();
  const stdout = input.stdout ?? process.stdout;
  const options = parseCliOptions(argv);
  const fs = {
    readFile: input.fs?.readFile ?? readFile,
    writeFile: input.fs?.writeFile ?? writeFile,
    mkdir: input.fs?.mkdir ?? mkdir,
    mkdtemp: input.fs?.mkdtemp ?? mkdtemp,
    rm: input.fs?.rm ?? rm,
    chmod: input.fs?.chmod ?? chmod,
    stat: input.fs?.stat ?? stat,
  };

  if (options.help) {
    stdout.write(helpText());
    return;
  }

  const artifactPath = resolve(
    cwd,
    options.artifactPath ??
      readOptionalEnv(env, "REVIEWROUTER_FINDINGS_ARTIFACT_PATH") ??
      reviewFindingsArtifactFileName,
  );
  let controlPlaneSession = options.skipPublish
    ? null
    : await maybeExchangeGitLabControlPlaneSession({
        env,
        fetchImpl: input.fetchImpl ?? fetch,
        retryPendingDispatch: true,
        retryDelay: input.retryDelay,
      });
  if (controlPlaneSession && "skipped" in controlPlaneSession) {
    stdout.write(
      `${JSON.stringify({ protocolVersion: 1, status: "skipped", reason: controlPlaneSession.reason }, null, 2)}\n`,
    );
    return;
  }
  if (
    !options.skipPublish &&
    readOptionalEnv(env, "REVIEWROUTER_REQUEST_ID") &&
    !controlPlaneSession
  )
    throw new Error("gitlab_control_plane_session_incomplete");
  if (
    controlPlaneSession &&
    readOptionalEnv(env, "REVIEWROUTER_REQUEST_ID") &&
    !options.modelOutputFile
  ) {
    if (
      controlPlaneSession.runnerEnvironment !== "gitlab-hosted" &&
      !(
        controlPlaneSession.runnerEnvironment === "self-hosted" &&
        isSelfManaged(controlPlaneSession.sourceBaseUrl)
      )
    )
      throw new Error("gitlab_review_hosted_runner_required");
    if (options.diffFile)
      throw new Error("gitlab_review_managed_diff_override_invalid");
    const apiUrl = readRequiredEnv(env, "REVIEWROUTER_API_URL");
    const idToken = readRequiredEnv(env, "REVIEWROUTER_ID_TOKEN");
    const jobToken = readRequiredEnv(env, "CI_JOB_TOKEN");
    const requestId = readRequiredEnv(env, "REVIEWROUTER_REQUEST_ID");
    const revision = {
      mergeRequestIid: readRequiredMergeRequestIid(env),
      headSha: readRequiredEnv(env, "REVIEWROUTER_HEAD_SHA"),
      ...readProtectedTarget(env),
    };
    const fetchImpl = input.fetchImpl ?? fetch;
    const authorization = await authorizeGitLabReviewRun({
      apiUrl,
      idToken,
      jobToken,
      requestId,
      pipelineId: readRequiredEnv(env, "CI_PIPELINE_ID"),
      jobId: readRequiredEnv(env, "CI_JOB_ID"),
      revision,
      fetchImpl,
      ...(input.now ? { now: () => input.now! } : {}),
    });
    if ("skipped" in authorization) {
      stdout.write(
        `${JSON.stringify({ protocolVersion: 1, status: "skipped", reason: "max_changed_lines_exceeded" }, null, 2)}\n`,
      );
      return;
    }
    const runtimeConfig = await fetchGitLabReviewRuntimeConfig({
      apiUrl,
      authorizationToken: authorization.authorizationToken,
      fetchImpl,
    });
    const result = await (input.runManaged ?? runGitLabManagedReviewProcess)({
      cwd,
      buildsDirectory: readRequiredEnv(env, "CI_BUILDS_DIR"),
      apiUrl,
      audience: readRequiredEnv(env, "REVIEWROUTER_ID_TOKEN_AUDIENCE"),
      repository: controlPlaneSession.repository,
      requestId,
      idToken,
      jobToken,
      revision,
      authorization,
      runtimeConfig,
      fetchImpl,
    });
    if (result.outcome !== "completed")
      throw new Error(`gitlab_review_managed_${result.outcome}`);
    stdout.write(
      `${JSON.stringify({ protocolVersion: 1, status: "completed", provider: "gitlab" }, null, 2)}\n`,
    );
    return;
  }
  // The default Codex process uses an isolated home. Fail before reading the
  // diff when it has neither auth nor an explicit provider configuration; a
  // workspace provider is not wired into this path yet.
  if (
    !options.modelOutputFile &&
    !readOptionalEnv(env, "REVIEWROUTER_CODEX_COMMAND") &&
    !readOptionalEnv(env, "OPENAI_API_KEY") &&
    !readOptionalEnv(env, "CODEX_AUTH_JSON") &&
    !readOptionalEnv(env, "CODEX_CONFIG_TOML")
  ) {
    throw new Error("gitlab_review_model_not_configured");
  }
  const modelOutput = options.modelOutputFile
    ? JSON.parse(
        await fs.readFile(resolve(cwd, options.modelOutputFile), "utf8"),
      )
    : await runCodexReview({
        cwd,
        env,
        fs,
        runCommand: input.runCommand ?? nodeCommandRunner,
        diff: await readDiff({
          cwd,
          env,
          options,
          fs,
          runCommand: input.runCommand ?? nodeCommandRunner,
        }),
      });
  const artifact = createReviewFindingsArtifactFromModelOutput({
    generatedAt: input.now ?? new Date(),
    modelOutput,
  });
  const artifactJson = stringifyReviewFindingsArtifact(artifact);
  await fs.mkdir(dirname(artifactPath), { recursive: true, mode: 0o700 });
  await fs.writeFile(artifactPath, artifactJson, {
    encoding: "utf8",
    mode: 0o600,
  });
  await fs.chmod(artifactPath, 0o600);

  if (options.skipPublish) {
    stdout.write(
      `${JSON.stringify(
        {
          protocolVersion: 1,
          status: "artifact_written",
          artifactPath,
          findingCount: artifact.findings.length,
        },
        null,
        2,
      )}\n`,
    );
    return;
  }

  // Analysis may take several minutes. Recheck the job, selected repository
  // and current MR head immediately before handing findings to the publisher.
  if (readOptionalEnv(env, "REVIEWROUTER_REQUEST_ID")) {
    await (input.runCommand ?? nodeCommandRunner)({
      command: "reviewrouter-gitlab-fetch-merge-request",
      args: [],
      cwd,
      env,
      timeoutMs: 60_000,
      maxStdoutBytes: 4_096,
      maxStderrBytes: 4_096,
    });
  }
  if (controlPlaneSession) {
    const currentSession = await maybeExchangeGitLabControlPlaneSession({
      env,
      fetchImpl: input.fetchImpl ?? fetch,
    });
    if (
      !currentSession ||
      "skipped" in currentSession ||
      currentSession.repository !== controlPlaneSession.repository ||
      currentSession.sourceBaseUrl !== controlPlaneSession.sourceBaseUrl ||
      currentSession.publisherAccountId !==
        controlPlaneSession.publisherAccountId
    ) {
      throw new Error("gitlab_control_plane_repository_changed");
    }
    controlPlaneSession = currentSession;
  }

  const target = buildGitLabTargetFromEnv(env);
  const instance = resolveJobGitLabInstance(
    env,
    controlPlaneSession,
    input.fetchImpl ?? fetch,
  );
  const encryptionKey = env.REVIEWROUTER_GITLAB_CREDENTIAL_KEY;
  const publisherToken = readOptionalEnv(env, "REVIEWROUTER_REQUEST_ID")
    ? await readProtectedGitLabPublisherCredential({
        env,
        fetchImpl: input.fetchImpl ?? fetch,
      })
    : encryptionKey !== undefined
      ? await readEncryptedGitLabPublisherCredential({
          projectId: target.repositoryExternalId,
          accountId: controlPlaneSession?.publisherAccountId ?? "",
          jobToken: readRequiredEnv(env, "CI_JOB_TOKEN"),
          key: encryptionKey,
          instance,
          now: input.now ?? new Date(),
        })
      : readRequiredEnv(env, "REVIEWROUTER_GITLAB_TOKEN");
  const result = await publishReviewFindingsArtifact(
    {
      artifactJson,
      target,
      marker:
        readOptionalEnv(env, "REVIEWROUTER_REVIEW_MARKER") ??
        `reviewrouter:gitlab:review`,
      ...readMaxInlineCommentsFromEnv(env),
      ...readOutputLanguageFromEnv(env),
    },
    {
      publisher: new GitLabReviewPublisher({
        token: publisherToken,
        apiBaseUrl: instance.apiUrl,
        bannerBaseUrl: readOptionalEnv(
          env,
          "REVIEWROUTER_REVIEW_BANNER_BASE_URL",
        ),
        fetchImpl: input.fetchImpl ?? fetch,
      }),
    },
  );

  stdout.write(
    `${JSON.stringify(
      {
        protocolVersion: 1,
        status: "published",
        artifactPath,
        provider: result.target.provider,
        repositoryExternalId: result.target.repositoryExternalId,
        changeRequestExternalId: result.target.changeRequestExternalId,
        inlineCommentCount: result.inlineCommentCount,
        summaryCommentCount: result.summaryCommentCount,
        skippedInlineFindings: result.skippedInlineFindings,
        externalIds: result.externalIds,
        ...(controlPlaneSession ? { controlPlaneSession } : {}),
      },
      null,
      2,
    )}\n`,
  );
}

function isSelfManaged(sourceBaseUrl: string | undefined): boolean {
  return !!sourceBaseUrl && sourceBaseUrl !== gitLabDotComBaseUrl;
}

/**
 * Where the job's GitLab credentials may go. A protected review uses only the
 * server-verified instance, so CI variables cannot redirect its tokens. Manual
 * jobs use the runner's own API URL and never fall back to another host.
 */
function resolveJobGitLabInstance(
  env: Readonly<Record<string, string | undefined>>,
  session: GitLabControlPlaneSessionMetadata | null,
  fetchImpl: FetchLike,
): GitLabInstance {
  if (readOptionalEnv(env, "REVIEWROUTER_REQUEST_ID"))
    return session?.sourceBaseUrl
      ? gitLabInstance(session.sourceBaseUrl, fetchImpl)
      : gitLabDotCom(fetchImpl);
  const apiUrl =
    readOptionalEnv(env, "REVIEWROUTER_GITLAB_API_BASE_URL") ??
    readOptionalEnv(env, "CI_API_V4_URL");
  return apiUrl
    ? gitLabInstanceFromOperatorApiUrl(apiUrl, fetchImpl)
    : gitLabDotCom(fetchImpl);
}

/** Release the bot credential only after analysis and fresh protected admission. */
async function readProtectedGitLabPublisherCredential(input: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetchImpl: FetchLike;
}): Promise<string> {
  const apiUrl = new URL(readRequiredEnv(input.env, "REVIEWROUTER_API_URL"));
  const isLoopback =
    apiUrl.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(apiUrl.hostname);
  if (
    (apiUrl.protocol !== "https:" && !isLoopback) ||
    apiUrl.username ||
    apiUrl.password ||
    apiUrl.search ||
    apiUrl.hash
  )
    throw new Error("gitlab_reviewrouter_api_url_invalid");
  const url = `${apiUrl.toString().replace(/\/+$/, "")}/api/gitlab/action/v1/publisher`;
  const response = await input.fetchImpl(url, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({
      idToken: readRequiredEnv(input.env, "REVIEWROUTER_ID_TOKEN"),
      jobToken: readRequiredEnv(input.env, "CI_JOB_TOKEN"),
      requestId: readRequiredEnv(input.env, "REVIEWROUTER_REQUEST_ID"),
      mergeRequestIid: readRequiredMergeRequestIid(input.env),
      headSha: readRequiredEnv(input.env, "REVIEWROUTER_HEAD_SHA"),
      ...readProtectedTarget(input.env),
    }),
  });
  if (!response.ok)
    throw new Error(
      `gitlab_protected_publisher_unavailable:${response.status}`,
    );
  const value: unknown = await response.json();
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("gitlab_protected_publisher_invalid");
  const record = value as Record<string, unknown>;
  if (
    record.protocolVersion !== 1 ||
    typeof record.publisherToken !== "string" ||
    !record.publisherToken ||
    record.publisherToken !== record.publisherToken.trim() ||
    record.publisherToken.length > 16_384
  )
    throw new Error("gitlab_protected_publisher_invalid");
  return record.publisherToken;
}

function parseCliOptions(argv: readonly string[]): CliOptions {
  const options: {
    artifactPath?: string;
    diffFile?: string;
    modelOutputFile?: string;
    skipPublish: boolean;
    help: boolean;
  } = { skipPublish: false, help: false };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (arg === "--artifact") {
      options.artifactPath = readCliValue(argv, index, arg);
      index += 1;
      continue;
    }
    if (arg === "--diff-file") {
      options.diffFile = readCliValue(argv, index, arg);
      index += 1;
      continue;
    }
    if (arg === "--model-output") {
      options.modelOutputFile = readCliValue(argv, index, arg);
      index += 1;
      continue;
    }
    if (arg === "--skip-publish") {
      options.skipPublish = true;
      continue;
    }
    throw new Error(`gitlab_review_argument_unknown:${arg}`);
  }
  return options;
}

function readCliValue(
  argv: readonly string[],
  index: number,
  option: string,
): string {
  const value = argv[index + 1];
  if (!value || value.startsWith("-")) {
    throw new Error(`gitlab_review_argument_value_missing:${option}`);
  }
  return value;
}

async function readDiff(input: {
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly options: CliOptions;
  readonly fs: Pick<FileSystem, "readFile" | "mkdtemp" | "rm" | "stat">;
  readonly runCommand: CommandRunner;
}): Promise<string> {
  if (input.options.diffFile) {
    return readBoundedDiff(
      resolve(input.cwd, input.options.diffFile),
      input.fs,
    );
  }
  const headSha =
    readOptionalEnv(input.env, "REVIEWROUTER_HEAD_SHA") ??
    readRequiredEnv(input.env, "CI_COMMIT_SHA");
  const baseSha = readOptionalEnv(input.env, "REVIEWROUTER_REQUEST_ID")
    ? readRequiredEnv(input.env, "REVIEWROUTER_MERGE_BASE_SHA")
    : (readOptionalEnv(input.env, "REVIEWROUTER_BASE_SHA") ??
      readOptionalEnv(input.env, "CI_MERGE_REQUEST_DIFF_BASE_SHA") ??
      (await resolveFallbackMergeRequestBaseSha({
        cwd: input.cwd,
        env: input.env,
        headSha,
        runCommand: input.runCommand,
      })));
  if (
    !/^[a-fA-F0-9]{40}$/u.test(baseSha) ||
    !/^[a-fA-F0-9]{40}$/u.test(headSha)
  )
    throw new Error("gitlab_review_diff_revision_invalid");
  const dir = await input.fs.mkdtemp(join(tmpdir(), "reviewrouter-diff-"));
  try {
    const path = join(dir, "review.diff");
    await input.runCommand({
      command: "git",
      args: [
        "diff",
        "--no-ext-diff",
        "--unified=80",
        `--output=${path}`,
        baseSha,
        headSha,
        "--",
      ],
      cwd: input.cwd,
      timeoutMs: readPositiveIntegerEnv(
        input.env,
        "REVIEWROUTER_GIT_DIFF_TIMEOUT_MS",
        60_000,
      ),
      maxStdoutBytes: 128_000,
      maxStderrBytes: 128_000,
    });
    const diff = await readBoundedDiff(path, input.fs);
    if (!diff.trim()) throw new Error("gitlab_review_diff_empty");
    return diff;
  } finally {
    await input.fs.rm(dir, { recursive: true, force: true });
  }
}

async function readBoundedDiff(
  path: string,
  fs: Pick<FileSystem, "readFile" | "stat">,
): Promise<string> {
  const metadata = await fs.stat(path);
  if (!metadata.isFile() || metadata.size > maxDiffBytes)
    throw new Error("gitlab_review_diff_too_large");
  const diff = await fs.readFile(path, "utf8");
  if (Buffer.byteLength(diff) > maxDiffBytes)
    throw new Error("gitlab_review_diff_too_large");
  return diff;
}

async function runCodexReview(input: {
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fs: FileSystem;
  readonly runCommand: CommandRunner;
  readonly diff: string;
}): Promise<unknown> {
  if (readOptionalEnv(input.env, "REVIEWROUTER_REQUEST_ID")) {
    return runIsolatedCodexReview(input);
  }
  const tempDir = await input.fs.mkdtemp(
    join(tmpdir(), "reviewrouter-gitlab-"),
  );
  try {
    const schemaFile = join(tempDir, "review-model-output.schema.json");
    const outputFile = join(tempDir, "review-model-output.json");
    await input.fs.writeFile(
      schemaFile,
      JSON.stringify(modelOutputJsonSchema),
      {
        encoding: "utf8",
        mode: 0o600,
      },
    );
    const codexHome = await prepareCodexHome({
      tempDir,
      env: input.env,
      fs: input.fs,
    });
    const hasExplicitConfig = !!readOptionalEnv(input.env, "CODEX_CONFIG_TOML");
    let configuredModelFailed = false;
    try {
      await input.runCommand({
        command:
          readOptionalEnv(input.env, "REVIEWROUTER_CODEX_COMMAND") ?? "codex",
        args: buildCodexExecArgs({
          model: readOptionalEnv(input.env, "CODEX_MODEL") ?? defaultCodexModel,
          reasoningEffort: readOptionalEnv(input.env, "CODEX_REASONING_EFFORT"),
          hasExplicitConfig,
          schemaFile,
          outputFile,
          workspace: input.cwd,
        }),
        cwd: input.cwd,
        env: buildCodexCommandEnvironment({ env: input.env, codexHome }),
        stdin: buildGitLabReviewPrompt({ env: input.env, diff: input.diff }),
        timeoutMs: readPositiveIntegerEnv(
          input.env,
          "REVIEWROUTER_CODEX_TIMEOUT_MS",
          defaultTimeoutMs,
        ),
        maxStdoutBytes: 128_000,
        maxStderrBytes: 128_000,
      });
    } catch (error) {
      if (!hasExplicitConfig) throw error;
      configuredModelFailed = true;
    }
    // Config parsing and provider diagnostics can quote individual secret
    // values from TOML; matching only the whole config cannot redact them, so
    // the original error is deliberately not attached as a cause.
    if (configuredModelFailed)
      throw new Error("gitlab_review_configured_model_failed");
    return JSON.parse(await input.fs.readFile(outputFile, "utf8"));
  } finally {
    await input.fs.rm(tempDir, { recursive: true, force: true });
  }
}

/** The protected job feeds only the diff to an unprivileged, empty filesystem. */
async function runIsolatedCodexReview(input: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly runCommand: CommandRunner;
  readonly diff: string;
}): Promise<unknown> {
  if (process.platform !== "linux" || process.getuid?.() !== 0)
    throw new Error("gitlab_review_isolation_unavailable");
  if (readOptionalEnv(input.env, "REVIEWROUTER_CODEX_COMMAND"))
    throw new Error("gitlab_review_isolation_command_invalid");
  const root = await mkdtemp(join(tmpdir(), "reviewrouter-model-jail-"));
  try {
    await chmod(root, 0o755);
    for (const path of [
      "bin",
      "etc/ssl/certs",
      "proc/self",
      "dev",
      "home/codex",
      "work",
      "tmp",
    ])
      await mkdir(join(root, path), { recursive: true, mode: 0o755 });
    for (const path of [
      "bin",
      "etc",
      "etc/ssl",
      "etc/ssl/certs",
      "proc",
      "proc/self",
      "dev",
      "home",
    ])
      await chmod(join(root, path), 0o755);
    await copyFile(
      "/usr/local/lib/reviewrouter-codex",
      join(root, "bin/codex"),
    );
    await chmod(join(root, "bin/codex"), 0o555);
    await copyFile(
      "/etc/ssl/certs/ca-certificates.crt",
      join(root, "etc/ssl/certs/ca-certificates.crt"),
    );
    await copyFile("/etc/resolv.conf", join(root, "etc/resolv.conf"));
    await copyFile("/etc/hosts", join(root, "etc/hosts"));
    for (const path of [
      "etc/ssl/certs/ca-certificates.crt",
      "etc/resolv.conf",
      "etc/hosts",
    ])
      await chmod(join(root, path), 0o444);
    await symlink("/bin/codex", join(root, "proc/self/exe"));
    await writeFile(join(root, "dev/null"), "", { mode: 0o666 });
    await chmod(join(root, "dev/null"), 0o666);
    await writeFile(
      join(root, "schema.json"),
      JSON.stringify(modelOutputJsonSchema),
      { mode: 0o444 },
    );
    await chmod(join(root, "schema.json"), 0o444);
    for (const path of ["home/codex", "work", "tmp"]) {
      await chown(join(root, path), 65534, 65534);
      await chmod(join(root, path), 0o700);
    }
    const home = join(root, "home/codex");
    for (const [name, key] of [
      ["auth.json", "CODEX_AUTH_JSON"],
      ["config.toml", "CODEX_CONFIG_TOML"],
    ] as const) {
      const value = readOptionalEnv(input.env, key);
      if (value) {
        const path = join(home, name);
        await writeFile(path, value, { mode: 0o600 });
        await chown(path, 65534, 65534);
        await chmod(path, 0o600);
      }
    }
    const config = !!readOptionalEnv(input.env, "CODEX_CONFIG_TOML");
    let configuredModelFailed = false;
    const args = buildCodexExecArgs({
      model: readOptionalEnv(input.env, "CODEX_MODEL") ?? defaultCodexModel,
      reasoningEffort: readOptionalEnv(input.env, "CODEX_REASONING_EFFORT"),
      hasExplicitConfig: config,
      schemaFile: "/schema.json",
      outputFile: "/work/review-model-output.json",
      workspace: "/work",
    });
    // Chroot is the filesystem boundary. The Codex inner sandbox cannot use
    // /proc in this minimal filesystem, so it must not be mistaken for one.
    const sandbox = args.indexOf("--sandbox");
    const isolatedArgs = [...args];
    isolatedArgs[sandbox + 1] = "danger-full-access";
    isolatedArgs.splice(
      isolatedArgs.indexOf("exec") + 1,
      0,
      "--skip-git-repo-check",
    );
    try {
      await input.runCommand({
        command: "/usr/sbin/chroot",
        args: [
          "--userspec=65534:65534",
          "--groups=65534",
          root,
          "/bin/codex",
          ...isolatedArgs,
        ],
        cwd: root,
        env: {
          PATH: "/bin",
          HOME: "/home/codex",
          CODEX_HOME: "/home/codex",
          TMPDIR: "/tmp",
          LANG: "C.UTF-8",
          CI: "true",
          OPENAI_API_KEY: input.env.OPENAI_API_KEY,
          CODEX_API_KEY: readOptionalEnv(input.env, "CODEX_AUTH_JSON")
            ? undefined
            : input.env.OPENAI_API_KEY,
        },
        stdin: buildGitLabReviewPrompt({ env: input.env, diff: input.diff }),
        timeoutMs: readPositiveIntegerEnv(
          input.env,
          "REVIEWROUTER_CODEX_TIMEOUT_MS",
          defaultTimeoutMs,
        ),
        maxStdoutBytes: 128_000,
        maxStderrBytes: 128_000,
      });
    } catch (error) {
      if (!config) throw error;
      configuredModelFailed = true;
    }
    // The original error is deliberately not attached: it can quote secrets.
    if (configuredModelFailed)
      throw new Error("gitlab_review_configured_model_failed");
    // The jailed process owns its output directory. Refuse symlinks, devices,
    // pipes and oversized output before reading anything as the privileged job.
    const file = await open(
      join(root, "work/review-model-output.json"),
      fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK,
    );
    try {
      const metadata = await file.stat();
      if (!metadata.isFile() || metadata.size > 2_000_000)
        throw new Error("gitlab_review_model_output_invalid");
      const bytes = Buffer.alloc(2_000_001);
      const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
      if (bytesRead > 2_000_000)
        throw new Error("gitlab_review_model_output_invalid");
      return JSON.parse(bytes.subarray(0, bytesRead).toString("utf8"));
    } finally {
      await file.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function buildCodexExecArgs(input: {
  readonly model: string;
  readonly reasoningEffort?: string | undefined;
  readonly hasExplicitConfig: boolean;
  readonly schemaFile: string;
  readonly outputFile: string;
  readonly workspace: string;
}): readonly string[] {
  const args = [
    "exec",
    "--model",
    input.model,
    "--sandbox",
    "read-only",
    "--config",
    'approval_policy="never"',
    "--ephemeral",
    "--ignore-rules",
    "--color",
    "never",
    "--cd",
    input.workspace,
    "--output-schema",
    input.schemaFile,
    "--output-last-message",
    input.outputFile,
    "-",
  ];
  // The home is a fresh private directory containing only explicitly supplied
  // files. Ignoring its config would also ignore CODEX_CONFIG_TOML.
  if (!input.hasExplicitConfig)
    args.splice(args.indexOf("--ephemeral"), 0, "--ignore-user-config");
  if (input.reasoningEffort?.trim()) {
    args.splice(
      args.indexOf("--ephemeral"),
      0,
      "--config",
      `model_reasoning_effort=${JSON.stringify(input.reasoningEffort.trim())}`,
    );
  }
  return args;
}

function buildGitLabReviewPrompt(input: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly diff: string;
}): string {
  return [
    "You are ReviewRouter normal merge request review runtime.",
    "",
    "Review only the provided GitLab merge request diff for bugs, security issues, and clear regressions.",
    "Return only JSON that matches the provided schema.",
    "Use category security only for a concrete issue affecting confidentiality, integrity, or a security control. Cite the relevant changed line. Use category other for general correctness issues.",
    "Use current/new-file line numbers for findings when available. For findings without a precise current line, set path, startLine, and endLine to null.",
    "",
    "Context:",
    JSON.stringify(
      {
        provider: "gitlab",
        projectPath: readOptionalEnv(input.env, "CI_PROJECT_PATH"),
        mergeRequestIid: readMergeRequestIid(input.env),
        headSha:
          readOptionalEnv(input.env, "REVIEWROUTER_HEAD_SHA") ??
          readOptionalEnv(input.env, "CI_COMMIT_SHA"),
        baseSha:
          readOptionalEnv(input.env, "REVIEWROUTER_BASE_SHA") ??
          readOptionalEnv(input.env, "CI_MERGE_REQUEST_DIFF_BASE_SHA"),
      },
      null,
      2,
    ),
    "",
    "Diff:",
    input.diff,
  ].join("\n");
}

async function prepareCodexHome(input: {
  readonly tempDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fs: Pick<FileSystem, "mkdir" | "writeFile" | "chmod">;
}): Promise<string> {
  const codexHome = join(input.tempDir, "codex-home");
  await input.fs.mkdir(codexHome, { recursive: true, mode: 0o700 });
  const authJson = readOptionalEnv(input.env, "CODEX_AUTH_JSON");
  if (authJson) {
    const authFile = join(codexHome, "auth.json");
    await input.fs.writeFile(authFile, authJson, {
      encoding: "utf8",
      mode: 0o600,
    });
    await input.fs.chmod(authFile, 0o600);
  }
  const configToml = readOptionalEnv(input.env, "CODEX_CONFIG_TOML");
  if (configToml) {
    const configFile = join(codexHome, "config.toml");
    await input.fs.writeFile(configFile, configToml, {
      encoding: "utf8",
      mode: 0o600,
    });
    await input.fs.chmod(configFile, 0o600);
  }
  return codexHome;
}

function buildCodexCommandEnvironment(input: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly codexHome: string;
}): Readonly<Record<string, string | undefined>> {
  return {
    PATH: input.env.PATH ?? process.env.PATH,
    HOME: input.codexHome,
    XDG_CONFIG_HOME: join(input.codexHome, "config"),
    XDG_CACHE_HOME: join(input.codexHome, "cache"),
    TMPDIR: input.env.TMPDIR ?? tmpdir(),
    TEMP: input.env.TEMP ?? tmpdir(),
    TMP: input.env.TMP ?? tmpdir(),
    LANG: input.env.LANG ?? "C.UTF-8",
    LC_ALL: input.env.LC_ALL,
    CI: "true",
    CODEX_HOME: input.codexHome,
    OPENAI_API_KEY: input.env.OPENAI_API_KEY,
    CODEX_API_KEY: readOptionalEnv(input.env, "CODEX_AUTH_JSON")
      ? undefined
      : input.env.OPENAI_API_KEY,
  };
}

function buildGitLabTargetFromEnv(
  env: Readonly<Record<string, string | undefined>>,
) {
  const protectedReview = !!readOptionalEnv(env, "REVIEWROUTER_REQUEST_ID");
  const startSha = protectedReview
    ? undefined
    : (readOptionalEnv(env, "REVIEWROUTER_START_SHA") ??
      readOptionalEnv(env, "CI_MERGE_REQUEST_DIFF_START_SHA"));
  return {
    provider: "gitlab" as const,
    repositoryExternalId:
      readOptionalEnv(env, "REVIEWROUTER_REPOSITORY_EXTERNAL_ID") ??
      readRequiredEnv(env, "CI_PROJECT_ID"),
    repositoryFullName:
      readOptionalEnv(env, "REVIEWROUTER_REPOSITORY_FULL_NAME") ??
      readRequiredEnv(env, "CI_PROJECT_PATH"),
    changeRequestExternalId: readRequiredMergeRequestIid(env),
    headSha:
      readOptionalEnv(env, "REVIEWROUTER_HEAD_SHA") ??
      readRequiredEnv(env, "CI_COMMIT_SHA"),
    baseSha: protectedReview
      ? readRequiredEnv(env, "REVIEWROUTER_MERGE_BASE_SHA")
      : (readOptionalEnv(env, "REVIEWROUTER_BASE_SHA") ??
        readOptionalEnv(env, "CI_MERGE_REQUEST_DIFF_BASE_SHA")),
    ...(startSha ? { startSha } : {}),
  };
}

async function resolveFallbackMergeRequestBaseSha(input: {
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly headSha: string;
  readonly runCommand: CommandRunner;
}): Promise<string> {
  readRequiredMergeRequestIid(input.env);
  const targetBranch =
    readOptionalEnv(input.env, "CI_MERGE_REQUEST_TARGET_BRANCH_NAME") ??
    readOptionalEnv(input.env, "CI_DEFAULT_BRANCH") ??
    "main";
  const result = await input.runCommand({
    command: "git",
    args: ["merge-base", `origin/${targetBranch}`, input.headSha],
    cwd: input.cwd,
    timeoutMs: readPositiveIntegerEnv(
      input.env,
      "REVIEWROUTER_GIT_DIFF_TIMEOUT_MS",
      60_000,
    ),
    maxStdoutBytes: 4_096,
    maxStderrBytes: 128_000,
  });
  const baseSha = result.stdout.trim();
  if (!/^[a-fA-F0-9]{40}$/.test(baseSha)) {
    throw new Error("gitlab_review_diff_base_sha_unavailable");
  }
  return baseSha;
}

async function maybeExchangeGitLabControlPlaneSession(input: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetchImpl: FetchLike;
  readonly retryPendingDispatch?: boolean | undefined;
  readonly retryDelay?: ((milliseconds: number) => Promise<void>) | undefined;
}): Promise<
  | GitLabControlPlaneSessionMetadata
  | { readonly skipped: true; readonly reason: "max_changed_lines_exceeded" }
  | null
> {
  const apiUrl = readOptionalEnv(input.env, "REVIEWROUTER_API_URL");
  const idToken = readOptionalEnv(input.env, "REVIEWROUTER_ID_TOKEN");
  if (!apiUrl && !idToken) {
    return null;
  }
  if (!apiUrl || !idToken) {
    throw new Error("gitlab_control_plane_session_incomplete");
  }

  const audience = readOptionalEnv(input.env, "REVIEWROUTER_ID_TOKEN_AUDIENCE");
  const requestId = readOptionalEnv(input.env, "REVIEWROUTER_REQUEST_ID");
  const url = `${normalizeUrlBase(apiUrl, "gitlab_reviewrouter_api_url_invalid")}/api/gitlab/action/v1/session/exchange`;
  const request = () =>
    input.fetchImpl(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      headers: {
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        idToken,
        ...(readOptionalEnv(input.env, "CI_JOB_TOKEN")
          ? { jobToken: readOptionalEnv(input.env, "CI_JOB_TOKEN") }
          : {}),
        ...(audience ? { audience } : {}),
        ...(requestId ? { requestId } : {}),
        ...(requestId ? readProtectedTarget(input.env) : {}),
        mergeRequestIid: readRequiredMergeRequestIid(input.env),
        headSha: requestId
          ? readRequiredEnv(input.env, "REVIEWROUTER_HEAD_SHA")
          : readRequiredEnv(input.env, "CI_COMMIT_SHA"),
      }),
    });
  let response = await request();
  // The protected admission decision is durable and idempotent. Retry a
  // temporary server failure once; redirects are never followed.
  if ([502, 503, 504].includes(response.status)) {
    response = await request();
  }
  // A protected job can start before the worker commits the pipeline/job
  // identity, and GitLab may not have collected the diff yet. Retry only the
  // explicit transient admission responses during startup.
  if (requestId && input.retryPendingDispatch) {
    for (let attempt = 0; attempt < 45; attempt += 1) {
      if (!(await isProtectedAdmissionPending(response))) break;
      await (
        input.retryDelay ??
        ((milliseconds) =>
          new Promise<void>((resolve) => setTimeout(resolve, milliseconds)))
      )(1_000);
      response = await request();
    }
  }
  if (!response.ok) {
    const code = (await readControlPlaneError(response))?.code;
    if (
      requestId &&
      response.status === 422 &&
      code === "gitlab_review_size_exceeded"
    )
      return { skipped: true, reason: "max_changed_lines_exceeded" };
    const safeCode =
      typeof code === "string" && /^[a-z0-9_]{1,96}$/u.test(code)
        ? `:${code}`
        : "";
    throw new Error(
      `gitlab_control_plane_session_exchange_failed:${response.status}${safeCode}`,
    );
  }
  const body = (await response.json()) as unknown;
  if (!isControlPlaneSessionExchangeResponse(body)) {
    throw new Error("gitlab_control_plane_session_exchange_invalid");
  }
  return {
    exchanged: true,
    repository: body.repository,
    expiresAt: body.expiresAt,
    ...(body.runnerEnvironment
      ? { runnerEnvironment: body.runnerEnvironment }
      : {}),
    ...(body.sourceBaseUrl ? { sourceBaseUrl: body.sourceBaseUrl } : {}),
    ...(body.publisherAccountId
      ? { publisherAccountId: body.publisherAccountId }
      : {}),
  };
}

async function isProtectedAdmissionPending(
  response: Response,
): Promise<boolean> {
  if (response.status !== 403 && response.status !== 503) return false;
  const error = await readControlPlaneError(response);
  return response.status === 403
    ? error?.code === "gitlab_protected_review_not_authorized"
    : error?.retryable === true;
}

async function readControlPlaneError(
  response: Response,
): Promise<{ readonly code?: unknown; readonly retryable?: unknown } | null> {
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => null);
  return body &&
    typeof body === "object" &&
    "error" in body &&
    body.error &&
    typeof body.error === "object"
    ? body.error
    : null;
}

function readProtectedTarget(
  env: Readonly<Record<string, string | undefined>>,
): {
  readonly targetBranch: string;
  readonly targetSha: string;
  readonly mergeBaseSha: string;
} {
  const encoded = readRequiredEnv(env, "REVIEWROUTER_TARGET_BRANCH_B64");
  if (!/^[A-Za-z0-9_-]{1,1366}$/u.test(encoded))
    throw new Error("gitlab_review_target_branch_invalid");
  const bytes = Buffer.from(encoded, "base64url");
  if (
    bytes.toString("base64url") !== encoded ||
    !bytes.length ||
    bytes.length > 1024
  )
    throw new Error("gitlab_review_target_branch_invalid");
  let targetBranch: string;
  try {
    targetBranch = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("gitlab_review_target_branch_invalid");
  }
  if (
    !targetBranch ||
    targetBranch.length > 255 ||
    /[\p{Cc}\u0020]/u.test(targetBranch)
  )
    throw new Error("gitlab_review_target_branch_invalid");
  const targetSha = readRequiredEnv(env, "REVIEWROUTER_TARGET_SHA");
  const mergeBaseSha = readRequiredEnv(env, "REVIEWROUTER_MERGE_BASE_SHA");
  if (
    !/^[a-f0-9]{40}$/u.test(targetSha) ||
    !/^[a-f0-9]{40}$/u.test(mergeBaseSha)
  )
    throw new Error("gitlab_review_target_revision_invalid");
  return { targetBranch, targetSha, mergeBaseSha };
}

function readMaxInlineCommentsFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): { readonly maxInlineComments?: number | undefined } {
  const value =
    readOptionalEnv(env, "REVIEWROUTER_MAX_INLINE_COMMENTS") ??
    readOptionalEnv(env, "INLINE_MAX_COMMENTS");
  return value
    ? {
        maxInlineComments: parseNonNegativeInteger(
          value,
          "gitlab_review_max_inline_comments_invalid",
        ),
      }
    : {};
}

function readOutputLanguageFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): { readonly outputLanguage?: string | undefined } {
  const value =
    readOptionalEnv(env, "REVIEW_OUTPUT_LANGUAGE") ??
    readOptionalEnv(env, "REVIEWROUTER_OUTPUT_LANGUAGE");
  return value ? { outputLanguage: value } : {};
}

function parseNonNegativeInteger(value: string, errorCode: string): number {
  if (!/^[0-9]+$/.test(value)) {
    throw new Error(errorCode);
  }
  return Number(value);
}

function readPositiveIntegerEnv(
  env: Readonly<Record<string, string | undefined>>,
  key: string,
  fallback: number,
): number {
  const value = readOptionalEnv(env, key);
  if (!value) {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`gitlab_review_env_invalid:${key}`);
  }
  return parsed;
}

function readRequiredEnv(
  env: Readonly<Record<string, string | undefined>>,
  key: string,
): string {
  const value = readOptionalEnv(env, key);
  if (!value) {
    throw new Error(`gitlab_review_env_missing:${key}`);
  }
  return value;
}

function readRequiredMergeRequestIid(
  env: Readonly<Record<string, string | undefined>>,
): string {
  const mergeRequestIid = readMergeRequestIid(env);
  if (!mergeRequestIid) {
    throw new Error("gitlab_review_env_missing:CI_MERGE_REQUEST_IID");
  }
  return mergeRequestIid;
}

function readMergeRequestIid(
  env: Readonly<Record<string, string | undefined>>,
): string | undefined {
  const explicit =
    readOptionalEnv(env, "REVIEWROUTER_CHANGE_REQUEST_EXTERNAL_ID") ??
    readOptionalEnv(env, "CI_MERGE_REQUEST_IID");
  if (explicit) {
    return explicit;
  }
  for (const key of ["CI_MERGE_REQUEST_REF_PATH", "CI_COMMIT_REF_NAME"]) {
    const value = readOptionalEnv(env, key);
    const match = value?.match(
      /^refs\/merge-requests\/([1-9][0-9]*)\/(?:head|merge)$/,
    );
    if (match?.[1]) {
      return match[1];
    }
  }
  const openMergeRequests = readOptionalEnv(env, "CI_OPEN_MERGE_REQUESTS");
  if (openMergeRequests) {
    const projectPath = readOptionalEnv(env, "CI_PROJECT_PATH");
    const matches = openMergeRequests
      .split(",")
      .map((entry) => entry.trim())
      .map((entry) => entry.match(/^(.+)!([1-9][0-9]*)$/))
      .filter((match): match is RegExpMatchArray => Boolean(match))
      .filter((match) => !projectPath || match[1] === projectPath);
    if (matches.length === 1 && matches[0]?.[2]) {
      return matches[0][2];
    }
  }
  return undefined;
}

function readOptionalEnv(
  env: Readonly<Record<string, string | undefined>>,
  key: string,
): string | undefined {
  const value = env[key]?.trim();
  return value ? value : undefined;
}

function normalizeUrlBase(value: string, errorCode: string): string {
  try {
    return new URL(value).toString().replace(/\/+$/, "");
  } catch {
    throw new Error(errorCode);
  }
}

function isControlPlaneSessionExchangeResponse(value: unknown): value is {
  readonly protocolVersion: 1;
  readonly sessionToken: string;
  readonly expiresAt: string;
  readonly repository: string;
  readonly publisherAccountId?: string | undefined;
  readonly runnerEnvironment?: string | undefined;
  readonly sourceBaseUrl?: string | undefined;
} {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    record.protocolVersion === 1 &&
    typeof record.sessionToken === "string" &&
    record.sessionToken.length > 0 &&
    typeof record.expiresAt === "string" &&
    record.expiresAt.length > 0 &&
    typeof record.repository === "string" &&
    record.repository.length > 0 &&
    (record.sourceBaseUrl === undefined ||
      (typeof record.sourceBaseUrl === "string" &&
        /^https:\/\/[a-z0-9.-]+$/u.test(record.sourceBaseUrl))) &&
    (record.runnerEnvironment === undefined ||
      record.runnerEnvironment === "gitlab-hosted" ||
      (record.runnerEnvironment === "self-hosted" &&
        isSelfManaged(record.sourceBaseUrl as string | undefined))) &&
    (record.publisherAccountId === undefined ||
      (typeof record.publisherAccountId === "string" &&
        /^[1-9][0-9]{0,15}$/u.test(record.publisherAccountId) &&
        Number.isSafeInteger(Number(record.publisherAccountId))))
  );
}

async function nodeCommandRunner(
  input: Parameters<CommandRunner>[0],
): Promise<{ readonly stdout: string; readonly stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(input.command, input.args, {
      cwd: input.cwd,
      env: input.env ?? process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let stdinClosedEarly = false;
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error("gitlab_review_command_timeout"));
    }, input.timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout = appendBounded(stdout, chunk, input.maxStdoutBytes);
    });
    child.stderr.on("data", (chunk: string) => {
      stderr = appendBounded(stderr, chunk, input.maxStderrBytes);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.stdin.on("error", (error: NodeJS.ErrnoException) => {
      // A child that exits early can close stdin before the prompt is written.
      // Its close handler reports the exit code and redacted diagnostics.
      if (error.code === "EPIPE") {
        stdinClosedEarly = true;
        return;
      }
      clearTimeout(timer);
      child.kill("SIGTERM");
      reject(new Error("gitlab_review_command_stdin_failed"));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(
          new Error(
            buildCommandFailureMessage({
              command: input.command,
              code,
              stderr,
              env: input.env ?? process.env,
            }),
          ),
        );
        return;
      }
      if (stdinClosedEarly) {
        reject(new Error("gitlab_review_command_stdin_failed"));
        return;
      }
      resolvePromise({ stdout, stderr });
    });
    if (input.stdin) {
      child.stdin.end(input.stdin);
    } else {
      child.stdin.end();
    }
  });
}

function buildCommandFailureMessage(input: {
  readonly command: string;
  readonly code: number | null;
  readonly stderr: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}): string {
  const stderrTail = redactCommandDiagnostic(input.stderr, input.env)
    .trim()
    .slice(-1_600);
  const base = `gitlab_review_command_failed:${input.command}:${input.code ?? "unknown"}`;
  return stderrTail ? `${base}:${stderrTail}` : base;
}

function redactCommandDiagnostic(
  value: string,
  env: Readonly<Record<string, string | undefined>>,
): string {
  let redacted = value
    .replace(/glpat-[A-Za-z0-9_-]+/g, "[redacted-gitlab-token]")
    .replace(/glft-[A-Za-z0-9_-]+/g, "[redacted-gitlab-token]")
    .replace(
      /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/g,
      "[redacted-jwt]",
    );
  for (const [key, secret] of Object.entries(env)) {
    if (!isSecretLikeEnvKey(key) || !secret || secret.length < 8) {
      continue;
    }
    redacted = redacted.split(secret).join(`[redacted:${key}]`);
  }
  return redacted;
}

function isSecretLikeEnvKey(key: string): boolean {
  return /(?:TOKEN|SECRET|PASSWORD|AUTH|API_KEY|PRIVATE_KEY|SESSION|COOKIE)/i.test(
    key,
  );
}

function appendBounded(
  current: string,
  chunk: string,
  maxBytes: number,
): string {
  const next = `${current}${chunk}`;
  const buffer = Buffer.from(next, "utf8");
  return buffer.byteLength <= maxBytes
    ? next
    : buffer.subarray(buffer.byteLength - maxBytes).toString("utf8");
}

function helpText(): string {
  return [
    "Usage: reviewrouter-gitlab-review [--artifact reviewrouter-findings.json] [--diff-file diff.patch] [--model-output model-output.json] [--skip-publish]",
    "",
    "Runs a GitLab MR review in CI, writes reviewrouter-findings.json, then publishes through GitLab MR Discussions.",
    "",
  ].join("\n");
}

function safeCliErrorCode(error: unknown): string {
  const message = error instanceof Error ? error.message : "unknown_error";
  if (
    /authorization|bearer|glpat-|gh[spou]_|github_pat_|sk-[a-z0-9]|api[_-]?key|secret|token/i.test(
      message,
    )
  ) {
    return "gitlab_review_error";
  }
  return message.replaceAll(/[^a-zA-Z0-9_:-]/g, "_").slice(0, 160);
}

const modelOutputJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["protocolVersion", "summaryMarkdown", "findings"],
  properties: {
    protocolVersion: { type: "integer", const: 1 },
    summaryMarkdown: { type: "string", minLength: 1, maxLength: 60_000 },
    findings: {
      type: "array",
      maxItems: 50,
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "severity",
          "category",
          "title",
          "body",
          "path",
          "startLine",
          "endLine",
        ],
        properties: {
          category: { type: "string", enum: ["security", "other"] },
          severity: {
            type: "string",
            enum: ["critical", "major", "minor", "info"],
          },
          title: { type: "string", minLength: 1, maxLength: 200 },
          body: { type: "string", minLength: 1, maxLength: 8_000 },
          path: { type: ["string", "null"], minLength: 1, maxLength: 500 },
          startLine: {
            type: ["integer", "null"],
            minimum: 1,
            maximum: 1_000_000,
          },
          endLine: {
            type: ["integer", "null"],
            minimum: 1,
            maximum: 1_000_000,
          },
        },
      },
    },
  },
} as const;

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  runGitLabReviewCli().catch((error: unknown) => {
    process.stderr.write(`${safeCliErrorCode(error)}\n`);
    process.exitCode = 1;
  });
}
