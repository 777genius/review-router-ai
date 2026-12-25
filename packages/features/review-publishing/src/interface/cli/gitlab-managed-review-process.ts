import { fork, execFile } from "node:child_process";
import {
  chmod,
  chown,
  lstat,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  stat,
} from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import {
  renewGitLabReviewRun,
  type GitLabReviewRunAuthorization,
  type GitLabReviewRuntimeConfig,
} from "./gitlab-review-run-authorization";

const exec = promisify(execFile);
const enginePath = "/usr/local/lib/reviewrouter-gitlab-engine.cjs";
const privilegeDropper = "/usr/bin/setpriv";
const modelSandbox = "/usr/bin/bwrap";
const engineUid = 65534;
const maxRuntimeMs = 28 * 60_000;

/** Run review in a separate unprivileged process with no GitLab job credentials. */
export async function runGitLabManagedReviewProcess(input: {
  readonly cwd: string;
  readonly buildsDirectory: string;
  readonly apiUrl: string;
  readonly audience: string;
  readonly repository: string;
  readonly requestId: string;
  readonly idToken: string;
  readonly jobToken: string;
  readonly revision: {
    readonly mergeRequestIid: string;
    readonly headSha: string;
    readonly targetBranch: string;
    readonly targetSha: string;
    readonly mergeBaseSha: string;
  };
  readonly authorization: GitLabReviewRunAuthorization;
  readonly runtimeConfig: GitLabReviewRuntimeConfig;
  readonly fetchImpl?: typeof fetch;
}): Promise<{ readonly outcome: string }> {
  if (
    process.platform !== "linux" ||
    process.getuid?.() !== 0 ||
    !isAbsolute(input.cwd) ||
    !isAbsolute(input.buildsDirectory) ||
    !/^[a-f0-9]{40}$/u.test(input.revision.headSha) ||
    !/^[a-f0-9]{40}$/u.test(input.revision.targetSha) ||
    !/^[a-f0-9]{40}$/u.test(input.revision.mergeBaseSha)
  )
    throw new Error("gitlab_review_engine_isolation_unavailable");
  const binaries = await Promise.all(
    [enginePath, privilegeDropper, modelSandbox].map((path) =>
      stat(path).catch(() => null),
    ),
  );
  if (
    binaries.some(
      (binary) =>
        !binary?.isFile() || binary.uid !== 0 || (binary.mode & 0o022) !== 0,
    )
  )
    throw new Error("gitlab_review_engine_unavailable");
  // GitLab's checkout and its sibling file-variable directory can both be
  // world-readable. GitLab.com admission requires a hosted ephemeral runner;
  // self-managed runners are trusted by their instance. Keep this directory private until job teardown: an
  // untrusted descendant may have escaped the engine's process group.
  const builds = resolve(input.buildsDirectory);
  const [buildsInfo, realBuilds, realProject] = await Promise.all([
    lstat(builds),
    realpath(builds),
    realpath(input.cwd),
  ]).catch(() => {
    throw new Error("gitlab_review_engine_isolation_unavailable");
  });
  const projectRelative = relative(builds, realProject);
  if (
    builds === sep ||
    builds !== realBuilds ||
    !buildsInfo.isDirectory() ||
    buildsInfo.uid !== 0 ||
    !projectRelative ||
    projectRelative === ".." ||
    projectRelative.startsWith(`..${sep}`) ||
    isAbsolute(projectRelative)
  )
    throw new Error("gitlab_review_engine_isolation_unavailable");
  const buildsMode = buildsInfo.mode & 0o7777;
  // GitLab can put TMPDIR inside the builds directory we just fenced. Use
  // the runtime image's separate system temporary directory for the engine.
  const root = await mkdtemp(join("/tmp", "reviewrouter-gitlab-engine-"));
  const workspace = join(root, "workspace"),
    home = join(root, "home"),
    temp = join(root, "tmp");
  const gitEnv = {
    PATH: "/usr/bin:/bin",
    HOME: root,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
  };
  try {
    await chmod(builds, buildsMode & ~0o077);
    await chmod(root, 0o755);
    await Promise.all([
      mkdir(workspace, { mode: 0o755 }),
      mkdir(home, { mode: 0o700 }),
      mkdir(temp, { mode: 0o700 }),
    ]);
    const git = async (args: string[]) => {
      try {
        return await exec(
          "/usr/bin/git",
          [
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "protocol.file.allow=always",
            ...args,
          ],
          { env: gitEnv, timeout: 120_000, maxBuffer: 16_384 },
        );
      } catch {
        throw new Error("gitlab_review_engine_checkout_failed");
      }
    };
    await git(["init", "--quiet", workspace]);
    await git([
      "-C",
      workspace,
      "fetch",
      "--quiet",
      "--no-tags",
      "--no-recurse-submodules",
      "--",
      input.cwd,
      "+refs/remotes/reviewrouter/mr-head:refs/reviewrouter/head",
      "+refs/remotes/reviewrouter/target:refs/reviewrouter/target",
    ]);
    await git([
      "-C",
      workspace,
      "checkout",
      "--quiet",
      "--detach",
      input.revision.headSha,
    ]);
    for (const sha of [
      input.revision.headSha,
      input.revision.targetSha,
      input.revision.mergeBaseSha,
    ])
      await git(["-C", workspace, "cat-file", "-e", `${sha}^{commit}`]);
    if (
      (await git(["-C", workspace, "rev-parse", "HEAD"])).stdout.trim() !==
      input.revision.headSha
    )
      throw new Error("gitlab_review_engine_checkout_failed");
    await chown(home, engineUid, engineUid);
    await chown(temp, engineUid, engineUid);
    try {
      await exec(
        "/usr/bin/chown",
        ["-hR", `${engineUid}:${engineUid}`, "--", workspace],
        { env: gitEnv, timeout: 120_000, maxBuffer: 4096 },
      );
    } catch {
      throw new Error("gitlab_review_engine_isolation_unavailable");
    }
    return await runChild(input, { workspace, home, temp });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function runChild(
  input: Parameters<typeof runGitLabManagedReviewProcess>[0],
  paths: { workspace: string; home: string; temp: string },
) {
  const child = fork(enginePath, [], {
    cwd: paths.workspace,
    execPath: privilegeDropper,
    execArgv: [
      `--reuid=${engineUid}`,
      `--regid=${engineUid}`,
      "--clear-groups",
      "--no-new-privs",
      "--",
      process.execPath,
    ],
    detached: true,
    env: {
      PATH: "/usr/local/bin:/usr/bin:/bin",
      HOME: paths.home,
      TMPDIR: paths.temp,
      RUNNER_TEMP: paths.temp,
      NODE_ENV: "production",
      REVIEWROUTER_GITLAB_SANDBOX_ROOT: dirname(paths.workspace),
    },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  return await new Promise<{ outcome: string }>((resolve, reject) => {
    let settled = false,
      sandboxReady = false,
      active = 0;
    const ids = new Set<number>();
    const timer = setTimeout(
      () => finish(new Error("gitlab_review_engine_timeout")),
      maxRuntimeMs,
    );
    const sandboxTimer = setTimeout(
      () => finish(new Error("gitlab_review_engine_isolation_unavailable")),
      15_000,
    );
    const interrupted = () =>
      finish(new Error("gitlab_review_engine_interrupted"));
    process.once("SIGINT", interrupted);
    process.once("SIGTERM", interrupted);
    const kill = () => {
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    };
    const finish = (error?: Error, result?: { outcome: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(sandboxTimer);
      process.removeListener("SIGINT", interrupted);
      process.removeListener("SIGTERM", interrupted);
      if (child.connected) child.disconnect();
      const complete = () => {
        if (error) reject(error);
        else resolve(result!);
      };
      if (child.pid && child.exitCode === null && child.signalCode === null) {
        child.once("exit", complete);
        kill();
      } else {
        if (child.pid) kill();
        complete();
      }
    };
    child.on("error", () =>
      finish(new Error("gitlab_review_engine_unavailable")),
    );
    child.on("exit", () => finish(new Error("gitlab_review_engine_failed")));
    child.on("message", (raw: unknown) => {
      if (settled || !isRecord(raw)) return;
      if (Buffer.byteLength(JSON.stringify(raw), "utf8") > 65_536)
        return finish(new Error("gitlab_review_engine_invalid"));
      if (!sandboxReady) {
        if (
          raw.type !== "sandbox-ready" ||
          raw.version !== 1 ||
          Object.keys(raw).length !== 2
        )
          return finish(
            new Error("gitlab_review_engine_isolation_unavailable"),
          );
        sandboxReady = true;
        clearTimeout(sandboxTimer);
        try {
          child.send(
            {
              type: "start",
              payload: {
                apiUrl: input.apiUrl,
                audience: input.audience,
                repository: input.repository,
                workspacePath: paths.workspace,
                workflowSchemaVersion: 1,
                receipt: input.authorization,
                runtimeConfig: input.runtimeConfig,
              },
            },
            (error) => {
              if (error) finish(new Error("gitlab_review_engine_unavailable"));
            },
          );
        } catch {
          return finish(new Error("gitlab_review_engine_unavailable"));
        }
        return;
      }
      if (raw.type === "result") {
        if (
          active !== 0 ||
          !isRecord(raw.result) ||
          typeof raw.result.outcome !== "string" ||
          ![
            "completed",
            "partial_completed",
            "superseded",
            "cancelled",
            "publication_not_applied",
            "publication_stale",
            "publication_unavailable",
            "failed",
          ].includes(raw.result.outcome)
        )
          return finish(new Error("gitlab_review_engine_invalid"));
        if (raw.result.outcome === "completed") {
          const receipt = raw.result.publicationReceipt;
          if (
            !isRecord(receipt) ||
            typeof receipt.publicationAttemptId !== "string" ||
            !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(
              receipt.publicationAttemptId,
            ) ||
            typeof receipt.canonicalReceiptSetHash !== "string" ||
            !/^[a-f0-9]{64}$/u.test(receipt.canonicalReceiptSetHash)
          )
            return finish(new Error("gitlab_review_engine_receipt_missing"));
        }
        return finish(undefined, { outcome: raw.result.outcome });
      }
      if (raw.type === "error")
        return finish(new Error("gitlab_review_engine_failed"));
      if (
        raw.type !== "renew" ||
        !Number.isSafeInteger(raw.id) ||
        Number(raw.id) < 1 ||
        !isRecord(raw.input) ||
        active >= 16 ||
        ids.size >= 128 ||
        ids.has(Number(raw.id))
      )
        return finish(new Error("gitlab_review_engine_invalid"));
      const id = Number(raw.id),
        request = raw.input;
      if (
        request.authorizationId !== input.authorization.authorizationId ||
        request.mutationEpoch !== input.authorization.mutationEpoch ||
        typeof request.authorizationToken !== "string" ||
        typeof request.idempotencyKey !== "string" ||
        typeof request.renewalRequestId !== "string" ||
        typeof request.requestedTtlMs !== "number"
      )
        return finish(new Error("gitlab_review_engine_invalid"));
      ids.add(id);
      active++;
      void renewGitLabReviewRun({
        apiUrl: input.apiUrl,
        idToken: input.idToken,
        jobToken: input.jobToken,
        requestId: input.requestId,
        revision: input.revision,
        authorizationId: input.authorization.authorizationId,
        authorizationToken: request.authorizationToken,
        idempotencyKey: request.idempotencyKey,
        renewalRequestId: request.renewalRequestId,
        requestedTtlMs: request.requestedTtlMs,
        mutationEpoch: input.authorization.mutationEpoch,
        ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
      })
        .then(
          (value) => {
            if (!settled && child.connected)
              child.send({ type: "renew-result", id, ok: true, value });
          },
          () => {
            if (!settled && child.connected)
              child.send({ type: "renew-result", id, ok: false });
          },
        )
        .finally(() => {
          active--;
        });
    });
    try {
      child.send({ type: "sandbox-probe" }, (error) => {
        if (error) finish(new Error("gitlab_review_engine_unavailable"));
      });
    } catch {
      finish(new Error("gitlab_review_engine_unavailable"));
    }
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
