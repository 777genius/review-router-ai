import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { runGitLabReviewCli } from "./reviewrouter-gitlab-review";

const headSha = "a".repeat(40);
const baseSha = "b".repeat(40);
const startSha = "c".repeat(40);

describe("reviewrouter-gitlab-review CLI", () => {
  it.skipIf(process.env.RUN_GITLAB_ADVANCED_TARGET_PUBLISH !== "1")(
    "publishes a fixture summary and inline discussion to a real advanced-target MR",
    async () => {
      const env = process.env;
      if (
        !env.RR_REVISION_TEST_TOKEN ||
        !env.CI_PROJECT_ID ||
        !env.CI_PROJECT_PATH ||
        !env.RR_TEST_MR_IID ||
        !env.RR_TEST_HEAD_SHA ||
        !env.RR_TEST_TARGET_SHA ||
        !env.RR_TEST_BASE_SHA
      )
        throw new Error("gitlab_advanced_target_fixture_missing");
      const cwd = await mkdtemp(
        join(tmpdir(), "reviewrouter-live-advanced-target-"),
      );
      try {
        await writeFile(
          join(cwd, "model.json"),
          JSON.stringify({
            protocolVersion: 1,
            summaryMarkdown: "Synthetic advanced target review.",
            findings: [
              {
                severity: "major",
                title: "Synthetic test finding",
                body: "Synthetic fixture comment.",
                path: "feature.txt",
                startLine: 1,
                endLine: 1,
              },
            ],
          }),
        );
        const providerFetch: typeof fetch = (url, init) => {
          if (String(url).endsWith("/session/exchange"))
            return Promise.resolve(
              jsonResponse({
                protocolVersion: 1,
                sessionToken: "fixture",
                expiresAt: "2099-01-01T00:00:00Z",
                repository: env.CI_PROJECT_PATH,
                publisherAccountId: env.RR_TEST_BOT_ID,
              }),
            );
          if (String(url).endsWith("/publisher"))
            return Promise.resolve(
              jsonResponse({
                protocolVersion: 1,
                publisherToken: env.RR_REVISION_TEST_TOKEN,
              }),
            );
          return fetch(url, init);
        };
        let output = "";
        await runGitLabReviewCli({
          argv: ["--model-output", "model.json"],
          cwd,
          fetchImpl: providerFetch,
          runCommand: vi.fn().mockResolvedValue({ stdout: "", stderr: "" }),
          stdout: {
            write: (chunk) => {
              output += chunk;
            },
          },
          env: {
            REVIEWROUTER_API_URL: "https://fixture.invalid",
            REVIEWROUTER_ID_TOKEN: "fixture-id",
            CI_JOB_TOKEN: "fixture-job",
            REVIEWROUTER_REQUEST_ID: `review-request-${"d".repeat(64)}`,
            REVIEWROUTER_HEAD_SHA: env.RR_TEST_HEAD_SHA,
            REVIEWROUTER_TARGET_BRANCH_B64:
              Buffer.from("release/next").toString("base64url"),
            REVIEWROUTER_TARGET_SHA: env.RR_TEST_TARGET_SHA,
            REVIEWROUTER_MERGE_BASE_SHA: env.RR_TEST_BASE_SHA,
            REVIEWROUTER_CHANGE_REQUEST_EXTERNAL_ID: env.RR_TEST_MR_IID,
            CI_PROJECT_ID: env.CI_PROJECT_ID,
            CI_PROJECT_PATH: env.CI_PROJECT_PATH,
          },
        });
        expect(JSON.parse(output)).toMatchObject({
          status: "published",
          inlineCommentCount: 1,
        });
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    },
  );
  it("publishes on GitLab's diff version when the target advanced after it was created", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "reviewrouter-advanced-target-"));
    const posts: URLSearchParams[] = [];
    try {
      await writeFile(
        join(cwd, "model.json"),
        JSON.stringify({
          protocolVersion: 1,
          summaryMarkdown: "Review",
          findings: [
            {
              severity: "major",
              title: "Issue",
              body: "Please fix this.",
              path: "src/app.ts",
              startLine: 2,
              endLine: 2,
            },
          ],
        }),
      );
      const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
        const href = String(url);
        if (href.endsWith("/session/exchange"))
          return jsonResponse({
            protocolVersion: 1,
            sessionToken: "session",
            expiresAt: "2027-01-01T00:00:00Z",
            repository: "group/project",
            publisherAccountId: "57",
          });
        if (href.endsWith("/publisher"))
          return jsonResponse({ protocolVersion: 1, publisherToken: "bot" });
        if (href.endsWith("/user")) return jsonResponse({ id: 57 });
        if (href.endsWith("/merge_requests/5"))
          return jsonResponse({
            iid: 5,
            project_id: 123,
            source_project_id: 123,
            target_project_id: 123,
            state: "opened",
            sha: headSha,
          });
        if (href.endsWith("/merge_requests/5/versions"))
          return jsonResponse([
            {
              head_commit_sha: headSha,
              base_commit_sha: baseSha,
              start_commit_sha: startSha,
            },
          ]);
        if (href.endsWith("/discussions?per_page=100&page=1"))
          return jsonResponse([]);
        if (href.endsWith("/diffs?per_page=100"))
          return jsonResponse([
            {
              old_path: "src/app.ts",
              new_path: "src/app.ts",
              diff: "@@ -1,1 +1,2 @@\n const old = true;\n+const added = true;\n",
            },
          ]);
        if (href.endsWith("/discussions") && init?.method === "POST") {
          posts.push(new URLSearchParams(String(init.body)));
          return jsonResponse({
            id: `discussion-${posts.length}`,
            notes: [{ id: posts.length }],
          });
        }
        throw new Error(`unexpected_fetch:${href}`);
      }) as unknown as typeof fetch;
      await runGitLabReviewCli({
        argv: ["--model-output", "model.json"],
        cwd,
        fetchImpl,
        runCommand: vi.fn().mockResolvedValue({ stdout: "", stderr: "" }),
        stdout: { write: () => undefined },
        env: {
          REVIEWROUTER_API_URL: "https://reviewrouter.test",
          REVIEWROUTER_ID_TOKEN: "id",
          CI_JOB_TOKEN: "job",
          REVIEWROUTER_REQUEST_ID: `review-request-${"d".repeat(64)}`,
          REVIEWROUTER_HEAD_SHA: headSha,
          REVIEWROUTER_TARGET_BRANCH_B64:
            Buffer.from("release").toString("base64url"),
          REVIEWROUTER_TARGET_SHA: "e".repeat(40),
          REVIEWROUTER_MERGE_BASE_SHA: baseSha,
          REVIEWROUTER_CHANGE_REQUEST_EXTERNAL_ID: "5",
          CI_PROJECT_ID: "123",
          CI_PROJECT_PATH: "group/project",
          REVIEWROUTER_GITLAB_API_BASE_URL: "https://gitlab.test/api/v4",
        },
      });
      const inline = posts.find((body) => body.has("position[start_sha]"));
      expect(inline?.get("position[start_sha]")).toBe(startSha);
      expect(inline?.get("position[base_sha]")).toBe(baseSha);
      expect(inline?.get("position[head_sha]")).toBe(headSha);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
  it("publishes a manual job to the runner's own instance, never GitLab.com", async () => {
    const hosts: string[] = [];
    const cwd = await mkdtemp(join(tmpdir(), "reviewrouter-self-managed-"));
    try {
      await writeFile(
        join(cwd, "model.json"),
        JSON.stringify({
          protocolVersion: 1,
          summaryMarkdown: "Fine.",
          findings: [],
        }),
      );
      await runGitLabReviewCli({
        argv: ["--model-output", "model.json"],
        cwd,
        fetchImpl: async (url) => {
          hosts.push(new URL(String(url)).host);
          return new Response("{}", { status: 500 });
        },
        stdout: { write: () => undefined },
        env: {
          CI_API_V4_URL: "https://gitlab.example.test/api/v4",
          REVIEWROUTER_GITLAB_TOKEN: "fixture",
          CI_PROJECT_ID: "1",
          CI_PROJECT_PATH: "group/project",
          CI_MERGE_REQUEST_IID: "5",
          CI_COMMIT_SHA: "a".repeat(40),
          CI_MERGE_REQUEST_DIFF_BASE_SHA: "b".repeat(40),
        },
      }).catch(() => undefined);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
    expect(new Set(hosts)).toEqual(new Set(["gitlab.example.test"]));
  });
  it("requests the protected bot credential only after model output and revalidation", async () => {
    const cwd = await mkdtemp(
      join(tmpdir(), "reviewrouter-protected-publisher-"),
    );
    try {
      await writeFile(
        join(cwd, "model.json"),
        JSON.stringify({
          protocolVersion: 1,
          summaryMarkdown: "Review",
          findings: [],
        }),
      );
      const paths: string[] = [];
      const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
        const href = String(url);
        paths.push(href);
        if (href.endsWith("/session/exchange"))
          return jsonResponse({
            protocolVersion: 1,
            sessionToken: "session",
            expiresAt: "2027-01-01T00:00:00Z",
            repository: "group/project",
            publisherAccountId: "57",
            sourceBaseUrl: "https://gitlab.test",
          });
        if (href.endsWith("/publisher")) {
          expect(JSON.parse(String(init?.body))).toMatchObject({
            idToken: "id",
            jobToken: "job",
            requestId: `review-request-${"d".repeat(64)}`,
            mergeRequestIid: "5",
            headSha,
          });
          return jsonResponse({
            protocolVersion: 1,
            publisherToken: "synthetic-bot-token",
          });
        }
        expect(new Headers(init?.headers).get("private-token")).toBe(
          "synthetic-bot-token",
        );
        return new Response(null, { status: 403 });
      }) as unknown as typeof fetch;
      await expect(
        runGitLabReviewCli({
          argv: ["--model-output", "model.json"],
          cwd,
          fetchImpl,
          runCommand: vi.fn().mockResolvedValue({ stdout: "", stderr: "" }),
          stdout: { write: () => undefined },
          env: {
            REVIEWROUTER_API_URL: "https://reviewrouter.test",
            REVIEWROUTER_ID_TOKEN: "id",
            CI_JOB_TOKEN: "job",
            REVIEWROUTER_REQUEST_ID: `review-request-${"d".repeat(64)}`,
            REVIEWROUTER_HEAD_SHA: headSha,
            REVIEWROUTER_TARGET_BRANCH_B64:
              Buffer.from("release").toString("base64url"),
            REVIEWROUTER_TARGET_SHA: startSha,
            REVIEWROUTER_MERGE_BASE_SHA: baseSha,
            REVIEWROUTER_CHANGE_REQUEST_EXTERNAL_ID: "5",
            CI_PROJECT_ID: "123",
            CI_PROJECT_PATH: "group/project",
            // A CI variable cannot redirect the bot token of a protected review.
            REVIEWROUTER_GITLAB_API_BASE_URL: "https://evil.test/api/v4",
          },
        }),
      ).rejects.toThrow();
      expect(paths.slice(0, 3)).toEqual([
        "https://reviewrouter.test/api/gitlab/action/v1/session/exchange",
        "https://reviewrouter.test/api/gitlab/action/v1/session/exchange",
        "https://reviewrouter.test/api/gitlab/action/v1/publisher",
      ]);
      expect(paths[3]).toContain("https://gitlab.test/api/v4");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
  it.skipIf(process.env.RUN_GITLAB_ISOLATION_PROBE !== "1")(
    "blocks a synthetic model from host secrets and rejects a symlink output",
    async () => {
      const cwd = await mkdtemp(
        join(tmpdir(), "reviewrouter-isolation-probe-"),
      );
      const hostSecret = join(cwd, "host-secret");
      try {
        await chmod(cwd, 0o755);
        await writeFile(hostSecret, "synthetic-host-secret", { mode: 0o644 });
        await chmod(hostSecret, 0o644);
        await writeFile(join(cwd, "diff.patch"), "+synthetic change\n");
        const run = (apiKey: string) =>
          runGitLabReviewCli({
            argv: ["--diff-file", "diff.patch", "--skip-publish"],
            cwd,
            env: {
              REVIEWROUTER_REQUEST_ID:
                "review-request-147f7ae7-4166-4244-9dcc-3306d1e77f76",
              REVIEWROUTER_HEAD_SHA: headSha,
              REVIEWROUTER_CHANGE_REQUEST_EXTERNAL_ID: "5",
              CI_PROJECT_PATH: "team/project",
              CI_JOB_TOKEN: "synthetic-job-secret",
              OPENAI_API_KEY: apiKey,
            },
            stdout: { write: () => undefined },
          });
        await run(`probe:${hostSecret}`);
        expect(
          await readFile(join(cwd, "reviewrouter-findings.json"), "utf8"),
        ).toContain("Isolated probe");
        await expect(run(`symlink:${hostSecret}`)).rejects.toMatchObject({
          code: "ELOOP",
        });
      } finally {
        await rm(hostSecret, { force: true });
        await rm(cwd, { recursive: true, force: true });
      }
    },
  );
  it.skipIf(process.env.RUN_GITLAB_ISOLATED_CODEX_INTEGRATION !== "1")(
    "runs the pinned Codex against a fixture provider inside the protected job jail",
    async () => {
      const cwd = await mkdtemp(join(tmpdir(), "reviewrouter-isolated-test-"));
      const requests: string[] = [];
      const text = JSON.stringify({
        protocolVersion: 1,
        summaryMarkdown: "Synthetic review",
        findings: [],
      });
      const message = {
        id: "msg_1",
        type: "message",
        role: "assistant",
        status: "completed",
        content: [{ type: "output_text", text, annotations: [] }],
      };
      const server = createServer((request, response) => {
        let body = "";
        request.on("data", (chunk) => {
          body += String(chunk);
        });
        request.on("end", () => {
          requests.push(body);
          response.writeHead(200, { "content-type": "text/event-stream" });
          for (const event of [
            {
              type: "response.created",
              response: { id: "resp_1", output: [] },
            },
            {
              type: "response.output_item.done",
              output_index: 0,
              item: message,
            },
            {
              type: "response.completed",
              response: {
                id: "resp_1",
                status: "completed",
                output: [message],
                usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
              },
            },
          ])
            response.write(`data: ${JSON.stringify(event)}\n\n`);
          response.end();
        });
      });
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      try {
        const address = server.address();
        if (!address || typeof address === "string") throw new Error("no_port");
        await writeFile(join(cwd, "diff.patch"), "+synthetic change\n");
        await runGitLabReviewCli({
          argv: ["--diff-file", "diff.patch", "--skip-publish"],
          cwd,
          env: {
            REVIEWROUTER_REQUEST_ID:
              "review-request-147f7ae7-4166-4244-9dcc-3306d1e77f76",
            REVIEWROUTER_HEAD_SHA: headSha,
            REVIEWROUTER_CHANGE_REQUEST_EXTERNAL_ID: "5",
            CI_PROJECT_PATH: "team/project",
            CI_JOB_TOKEN: "synthetic-job-secret",
            CODEX_MODEL: "fixture-model",
            REVIEWROUTER_CODEX_TIMEOUT_MS: "20000",
            CODEX_CONFIG_TOML: [
              "model_provider = 'fixture'",
              "[model_providers.fixture]",
              "name = 'Fixture'",
              `base_url = 'http://127.0.0.1:${address.port}/v1'`,
              "wire_api = 'responses'",
              "requires_openai_auth = false",
            ].join("\n"),
          },
          stdout: { write: () => undefined },
        });
        expect(requests.length).toBeGreaterThan(0);
        expect(requests.join("\n")).not.toContain("synthetic-job-secret");
        expect(
          await readFile(join(cwd, "reviewrouter-findings.json"), "utf8"),
        ).toContain("Synthetic review");
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        );
        await rm(cwd, { recursive: true, force: true });
      }
    },
  );
  it("sends the requested MR head and dispatch identity for a protected pipeline", async () => {
    const requestId = "147f7ae7-4166-4244-9dcc-3306d1e77f76";
    const fetchImpl = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body))).toMatchObject({
        requestId,
        headSha,
        targetBranch: "release",
        targetSha: startSha,
        mergeBaseSha: baseSha,
        mergeRequestIid: "5",
        jobToken: "job",
      });
      return new Response(null, { status: 403 });
    }) as unknown as typeof fetch;
    await expect(
      runGitLabReviewCli({
        argv: ["--model-output", "unused.json"],
        env: {
          REVIEWROUTER_API_URL: "https://reviewrouter.test",
          REVIEWROUTER_ID_TOKEN: "id",
          CI_JOB_TOKEN: "job",
          REVIEWROUTER_REQUEST_ID: requestId,
          REVIEWROUTER_HEAD_SHA: headSha,
          REVIEWROUTER_TARGET_BRANCH_B64:
            Buffer.from("release").toString("base64url"),
          REVIEWROUTER_TARGET_SHA: startSha,
          REVIEWROUTER_MERGE_BASE_SHA: baseSha,
          REVIEWROUTER_CHANGE_REQUEST_EXTERNAL_ID: "5",
          CI_COMMIT_SHA: "b".repeat(40),
        },
        fetchImpl,
        stdout: { write: () => undefined },
      }),
    ).rejects.toThrow("gitlab_control_plane_session_exchange_failed:403");
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
  it("finishes a size-limited protected review as skipped without invoking the model", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json(
          { error: { code: "gitlab_review_size_exceeded" } },
          { status: 422 },
        ),
      );
    const runCommand = vi.fn();
    const output = vi.fn<(chunk: string) => void>();
    await runGitLabReviewCli({
      env: {
        REVIEWROUTER_API_URL: "https://reviewrouter.test",
        REVIEWROUTER_ID_TOKEN: "id",
        CI_JOB_TOKEN: "job",
        REVIEWROUTER_REQUEST_ID: `review-request-${"d".repeat(64)}`,
        REVIEWROUTER_HEAD_SHA: headSha,
        REVIEWROUTER_TARGET_BRANCH_B64:
          Buffer.from("release").toString("base64url"),
        REVIEWROUTER_TARGET_SHA: startSha,
        REVIEWROUTER_MERGE_BASE_SHA: baseSha,
        REVIEWROUTER_CHANGE_REQUEST_EXTERNAL_ID: "5",
      },
      fetchImpl,
      runCommand,
      stdout: { write: output },
    });
    expect(JSON.parse(output.mock.calls[0]![0] as string)).toEqual({
      protocolVersion: 1,
      status: "skipped",
      reason: "max_changed_lines_exceeded",
    });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(runCommand).not.toHaveBeenCalled();
  });
  it("does not treat unrelated 422 errors as a skipped review", async () => {
    await expect(
      runGitLabReviewCli({
        env: {
          REVIEWROUTER_API_URL: "https://reviewrouter.test",
          REVIEWROUTER_ID_TOKEN: "id",
          CI_JOB_TOKEN: "job",
          REVIEWROUTER_REQUEST_ID: `review-request-${"d".repeat(64)}`,
          REVIEWROUTER_HEAD_SHA: headSha,
          REVIEWROUTER_TARGET_BRANCH_B64:
            Buffer.from("release").toString("base64url"),
          REVIEWROUTER_TARGET_SHA: startSha,
          REVIEWROUTER_MERGE_BASE_SHA: baseSha,
          REVIEWROUTER_CHANGE_REQUEST_EXTERNAL_ID: "5",
        },
        fetchImpl: vi
          .fn<typeof fetch>()
          .mockResolvedValue(
            Response.json({ error: { code: "other" } }, { status: 422 }),
          ),
        stdout: { write: () => undefined },
      }),
    ).rejects.toThrow("gitlab_control_plane_session_exchange_failed:422");
  });
  it("waits briefly for the durable protected dispatch before rejecting startup", async () => {
    const denial = () =>
      Response.json(
        { error: { code: "gitlab_protected_review_not_authorized" } },
        { status: 403 },
      );
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(denial())
      .mockResolvedValueOnce(denial())
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    const retryDelay = vi.fn().mockResolvedValue(undefined);
    await expect(
      runGitLabReviewCli({
        argv: ["--model-output", "unused.json"],
        fetchImpl,
        retryDelay,
        env: {
          REVIEWROUTER_API_URL: "https://reviewrouter.test",
          REVIEWROUTER_ID_TOKEN: "id",
          CI_JOB_TOKEN: "job",
          REVIEWROUTER_REQUEST_ID: `review-request-${"d".repeat(64)}`,
          REVIEWROUTER_HEAD_SHA: headSha,
          REVIEWROUTER_TARGET_BRANCH_B64:
            Buffer.from("release").toString("base64url"),
          REVIEWROUTER_TARGET_SHA: startSha,
          REVIEWROUTER_MERGE_BASE_SHA: baseSha,
          REVIEWROUTER_CHANGE_REQUEST_EXTERNAL_ID: "5",
        },
        stdout: { write: () => undefined },
      }),
    ).rejects.toThrow("gitlab_control_plane_session_exchange_failed:401");
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(retryDelay).toHaveBeenCalledTimes(2);
    expect(retryDelay).toHaveBeenCalledWith(1_000);
  });

  it("bounds startup retries when a protected job is never admitted", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementation(async () =>
        Response.json(
          { error: { code: "gitlab_protected_review_not_authorized" } },
          { status: 403 },
        ),
      );
    const retryDelay = vi.fn().mockResolvedValue(undefined);
    await expect(
      runGitLabReviewCli({
        argv: ["--model-output", "unused.json"],
        fetchImpl,
        retryDelay,
        env: {
          REVIEWROUTER_API_URL: "https://reviewrouter.test",
          REVIEWROUTER_ID_TOKEN: "id",
          CI_JOB_TOKEN: "job",
          REVIEWROUTER_REQUEST_ID: `review-request-${"d".repeat(64)}`,
          REVIEWROUTER_HEAD_SHA: headSha,
          REVIEWROUTER_TARGET_BRANCH_B64:
            Buffer.from("release").toString("base64url"),
          REVIEWROUTER_TARGET_SHA: startSha,
          REVIEWROUTER_MERGE_BASE_SHA: baseSha,
          REVIEWROUTER_CHANGE_REQUEST_EXTERNAL_ID: "5",
        },
        stdout: { write: () => undefined },
      }),
    ).rejects.toThrow("gitlab_control_plane_session_exchange_failed:403");
    expect(fetchImpl).toHaveBeenCalledTimes(46);
    expect(retryDelay).toHaveBeenCalledTimes(45);
  });
  it("retries an admission the server marks as retryable", async () => {
    const pending = () =>
      Response.json(
        { error: { code: "gitlab_review_admission_changed", retryable: true } },
        { status: 503 },
      );
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(pending())
      .mockResolvedValueOnce(pending())
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    const retryDelay = vi.fn().mockResolvedValue(undefined);
    await expect(
      runGitLabReviewCli({
        argv: ["--model-output", "unused.json"],
        fetchImpl,
        retryDelay,
        env: {
          REVIEWROUTER_API_URL: "https://reviewrouter.test",
          REVIEWROUTER_ID_TOKEN: "id",
          CI_JOB_TOKEN: "job",
          REVIEWROUTER_REQUEST_ID: `review-request-${"d".repeat(64)}`,
          REVIEWROUTER_HEAD_SHA: headSha,
          REVIEWROUTER_TARGET_BRANCH_B64:
            Buffer.from("release").toString("base64url"),
          REVIEWROUTER_TARGET_SHA: startSha,
          REVIEWROUTER_MERGE_BASE_SHA: baseSha,
          REVIEWROUTER_CHANGE_REQUEST_EXTERNAL_ID: "5",
        },
        stdout: { write: () => undefined },
      }),
    ).rejects.toThrow("gitlab_control_plane_session_exchange_failed:401");
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(retryDelay).toHaveBeenCalledTimes(1);
  });
  it.skipIf(process.env.RUN_GITLAB_REAL_DIFF_INTEGRATION !== "1")(
    "reads a real git diff before invoking the configured model command",
    async () => {
      const { CI_PROJECT_DIR, CI_COMMIT_SHA, CI_COMMIT_BEFORE_SHA } =
        process.env;
      if (!CI_PROJECT_DIR || !CI_COMMIT_SHA || !CI_COMMIT_BEFORE_SHA)
        throw new Error("gitlab_real_diff_fixture_missing");
      await expect(
        runGitLabReviewCli({
          argv: ["--skip-publish"],
          cwd: CI_PROJECT_DIR,
          env: {
            CI_COMMIT_SHA,
            CI_MERGE_REQUEST_DIFF_BASE_SHA: CI_COMMIT_BEFORE_SHA,
            REVIEWROUTER_CODEX_COMMAND: "/bin/false",
          },
          stdout: { write: () => undefined },
        }),
      ).rejects.toThrow("gitlab_review_command_failed:/bin/false:");
    },
  );

  it("rejects an oversized diff before sending a partial review to the model", async () => {
    const runCommand = vi.fn(async (input) => {
      if (input.command !== "git") throw new Error("unexpected_model_call");
      const output = input.args.find((arg: string) =>
        arg.startsWith("--output="),
      );
      if (!output) throw new Error("missing_diff_output");
      await writeFile(output.slice("--output=".length), "x".repeat(2_000_001));
      return { stdout: "", stderr: "" };
    });
    await expect(
      runGitLabReviewCli({
        argv: ["--skip-publish"],
        env: {
          OPENAI_API_KEY: "fixture-only",
          CI_COMMIT_SHA: headSha,
          CI_MERGE_REQUEST_DIFF_BASE_SHA: baseSha,
        },
        runCommand,
        stdout: { write: () => undefined },
      }),
    ).rejects.toThrow("gitlab_review_diff_too_large");
    expect(runCommand).toHaveBeenCalledOnce();
  });
  it("reports missing model access before reading the diff or starting the default runner", async () => {
    const runCommand = vi.fn();
    await expect(
      runGitLabReviewCli({
        argv: ["--skip-publish"],
        env: {},
        runCommand,
        stdout: { write: () => undefined },
      }),
    ).rejects.toThrow("gitlab_review_model_not_configured");
    expect(runCommand).not.toHaveBeenCalled();
  });

  it("allows an explicitly configured Codex provider without an API key", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "reviewrouter-gitlab-review-"));
    try {
      await writeFile(join(cwd, "diff.patch"), "+example\n");
      const runCommand = vi.fn(async (input) => {
        expect(input.args).not.toContain("--ignore-user-config");
        expect(
          await readFile(join(input.env.CODEX_HOME, "config.toml"), "utf8"),
        ).toBe("model_provider = 'custom'");
        const output =
          input.args[input.args.indexOf("--output-last-message") + 1];
        if (!output) throw new Error("missing_output");
        await writeFile(
          output,
          JSON.stringify({
            protocolVersion: 1,
            summaryMarkdown: "Review completed.",
            findings: [],
          }),
        );
        return { stdout: "", stderr: "" };
      });
      await expect(
        runGitLabReviewCli({
          argv: ["--diff-file", "diff.patch", "--skip-publish"],
          cwd,
          env: {
            CODEX_CONFIG_TOML: "model_provider = 'custom'",
            CI_PROJECT_PATH: "group/project",
            CI_COMMIT_SHA: headSha,
          },
          runCommand,
          stdout: { write: () => undefined },
        }),
      ).resolves.toBeUndefined();
      expect(runCommand).toHaveBeenCalledOnce();
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it.skipIf(process.env.RUN_GITLAB_CODEX_CONFIG_INTEGRATION !== "1")(
    "loads the explicit provider config in the real pinned Codex process",
    async () => {
      const cwd = await mkdtemp(join(tmpdir(), "reviewrouter-gitlab-review-"));
      let requests = 0;
      const server = createServer((_request, response) => {
        requests += 1;
        response.writeHead(400, { "content-type": "application/json" });
        response.end('{"error":{"message":"fixture refusal"}}');
      });
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      try {
        const address = server.address();
        if (!address || typeof address === "string") throw new Error("no_port");
        await writeFile(join(cwd, "diff.patch"), "+example\n");
        await expect(
          runGitLabReviewCli({
            argv: ["--diff-file", join(cwd, "diff.patch"), "--skip-publish"],
            cwd: process.env.CI_PROJECT_DIR,
            env: {
              PATH: process.env.PATH,
              CODEX_CONFIG_TOML: [
                'model_provider = "fixture"',
                "[model_providers.fixture]",
                'name = "Fixture"',
                `base_url = "http://127.0.0.1:${address.port}/v1"`,
                'wire_api = "responses"',
                "requires_openai_auth = false",
              ].join("\n"),
              CODEX_MODEL: "fixture-model",
              REVIEWROUTER_CODEX_TIMEOUT_MS: "20000",
              CI_PROJECT_PATH: "group/project",
              CI_COMMIT_SHA: headSha,
            },
            stdout: { write: () => undefined },
          }),
        ).rejects.toThrow("gitlab_review_configured_model_failed");
        expect(requests).toBeGreaterThan(0);
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        );
        await rm(cwd, { recursive: true, force: true });
      }
    },
  );

  it("does not expose provider config fragments in model errors", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "reviewrouter-gitlab-review-"));
    try {
      await writeFile(join(cwd, "diff.patch"), "+example\n");
      await expect(
        runGitLabReviewCli({
          argv: ["--diff-file", "diff.patch", "--skip-publish"],
          cwd,
          env: { CODEX_CONFIG_TOML: 'token = "sensitive-fragment"' },
          runCommand: async () => {
            throw new Error('parse error: token = "sensitive-fragment"');
          },
          stdout: { write: () => undefined },
        }),
      ).rejects.toThrow(/^gitlab_review_configured_model_failed$/);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("does not forward GitLab job credentials through a redirect", async () => {
    let requests = 0;
    let redirectedRequests = 0;
    const server = createServer((request, response) => {
      requests += 1;
      if (request.url === "/redirect-target") {
        redirectedRequests += 1;
        response.writeHead(200).end();
        return;
      }
      response.writeHead(307, { Location: "/redirect-target" }).end();
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("no_port");
      await expect(
        runGitLabReviewCli({
          argv: ["--model-output", "unused.json"],
          env: {
            REVIEWROUTER_API_URL: `http://127.0.0.1:${address.port}`,
            REVIEWROUTER_ID_TOKEN: "gitlab-id-token",
            CI_JOB_TOKEN: "gitlab-job-token",
            CI_MERGE_REQUEST_IID: "5",
            CI_COMMIT_SHA: headSha,
          },
          stdout: { write: () => undefined },
        }),
      ).rejects.toThrow();
      expect(requests).toBe(1);
      expect(redirectedRequests).toBe(0);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });

  it("runs GitLab CI review, writes findings artifact, and publishes safe metadata", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "reviewrouter-gitlab-review-"));
    const artifactPath = join(cwd, "reviewrouter-findings.json");
    const postedBodies: string[] = [];
    const runCommand = vi.fn(async (input) => {
      if (input.command === "git") {
        const output = input.args[3];
        if (!output?.startsWith("--output="))
          throw new Error("missing_diff_output");
        expect(input.args).toEqual([
          "diff",
          "--no-ext-diff",
          "--unified=80",
          output,
          baseSha,
          headSha,
          "--",
        ]);
        await writeFile(
          output.slice("--output=".length),
          "@@ -1,1 +1,2 @@\n const old = true;\n+const added = true;\n",
        );
        return {
          stdout: "",
          stderr: "",
        };
      }
      if (input.command === "codex") {
        expect(input.args).toContain("--ignore-user-config");
        expect(input.stdin).toContain("const added = true");
        expect(input.env.CODEX_API_KEY).toBe("openai-test-api-key");
        expect(input.env.CI_JOB_TOKEN).toBeUndefined();
        expect(input.env.REVIEWROUTER_ID_TOKEN).toBeUndefined();
        const outputFile =
          input.args[input.args.indexOf("--output-last-message") + 1];
        if (!outputFile) {
          throw new Error("missing_output_file");
        }
        await writeFile(
          outputFile,
          JSON.stringify({
            protocolVersion: 1,
            summaryMarkdown: "Review completed.",
            findings: [
              {
                severity: "major",
                title: "Added branch needs guard",
                body: "The added branch should validate input first.",
                path: "src/app.ts",
                startLine: 2,
                endLine: 2,
              },
            ],
          }),
        );
        return { stdout: "", stderr: "" };
      }
      throw new Error(`unexpected_command:${input.command}`);
    });
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      if (
        href ===
        "https://reviewrouter.test/api/gitlab/action/v1/session/exchange"
      ) {
        expect(init?.method).toBe("POST");
        expect(init?.redirect).toBe("error");
        expect(init?.signal).toBeInstanceOf(AbortSignal);
        expect(JSON.parse(String(init?.body))).toEqual({
          idToken: "gitlab-id-token",
          jobToken: "ci-job-token",
          audience: "reviewrouter",
          mergeRequestIid: "5",
          headSha,
        });
        return jsonResponse({
          protocolVersion: 1,
          sessionToken: "gitlab-session-secret",
          expiresAt: "2026-05-30T12:15:00.000Z",
          repository: "group/project",
        });
      }
      if (href.endsWith("/projects/123/merge_requests/5")) {
        return jsonResponse({
          iid: 5,
          project_id: 123,
          source_project_id: 123,
          target_project_id: 123,
          state: "opened",
          sha: headSha,
        });
      }
      if (href.endsWith("/projects/123/merge_requests/5/versions")) {
        return jsonResponse([
          {
            head_commit_sha: headSha,
            base_commit_sha: baseSha,
            start_commit_sha: startSha,
          },
        ]);
      }
      if (
        href.endsWith(
          "/projects/123/merge_requests/5/discussions?per_page=100&page=1",
        )
      ) {
        return jsonResponse([]);
      }
      if (href.endsWith("/projects/123/merge_requests/5/diffs?per_page=100")) {
        return jsonResponse([
          {
            old_path: "src/app.ts",
            new_path: "src/app.ts",
            diff: "@@ -1,1 +1,2 @@\n const old = true;\n+const added = true;\n",
          },
        ]);
      }
      if (
        href.endsWith("/projects/123/merge_requests/5/discussions") &&
        init?.method === "POST"
      ) {
        postedBodies.push(String(init.body));
        return jsonResponse({
          id: `discussion-${postedBodies.length}`,
          notes: [{ id: postedBodies.length }],
        });
      }
      throw new Error(`unexpected_fetch:${href}`);
    }) as unknown as typeof fetch;
    let output = "";

    try {
      await runGitLabReviewCli({
        argv: ["--artifact", artifactPath],
        cwd,
        env: {
          PATH: process.env.PATH,
          REVIEWROUTER_API_URL: "https://reviewrouter.test",
          CI_JOB_TOKEN: "ci-job-token",
          REVIEWROUTER_ID_TOKEN: "gitlab-id-token",
          REVIEWROUTER_ID_TOKEN_AUDIENCE: "reviewrouter",
          REVIEWROUTER_GITLAB_TOKEN: "glpat-test",
          REVIEWROUTER_GITLAB_API_BASE_URL: "https://gitlab.test/api/v4",
          CODEX_MODEL: "gpt-5.5",
          OPENAI_API_KEY: "openai-test-api-key",
          CI_PROJECT_ID: "123",
          CI_PROJECT_PATH: "group/project",
          CI_MERGE_REQUEST_IID: "5",
          CI_COMMIT_SHA: headSha,
          CI_MERGE_REQUEST_DIFF_BASE_SHA: baseSha,
        },
        fetchImpl,
        runCommand,
        now: new Date("2026-05-30T12:00:00.000Z"),
        stdout: { write: (chunk) => (output += chunk) },
      });

      const result = JSON.parse(output) as {
        readonly status: string;
        readonly inlineCommentCount: number;
        readonly externalIds: readonly string[];
        readonly controlPlaneSession: {
          readonly exchanged: true;
          readonly repository: string;
          readonly expiresAt: string;
        };
      };
      const artifact = JSON.parse(await readFile(artifactPath, "utf8")) as {
        readonly findings: readonly [{ readonly fingerprint: string }];
      };

      expect(result.status).toBe("published");
      expect(result.inlineCommentCount).toBe(1);
      expect(result.externalIds).toHaveLength(2);
      expect(result.controlPlaneSession).toEqual({
        exchanged: true,
        repository: "group/project",
        expiresAt: "2026-05-30T12:15:00.000Z",
      });
      expect(output).not.toContain("validate input first");
      expect(output).not.toContain("gitlab-id-token");
      expect(output).not.toContain("ci-job-token");
      expect(output).not.toContain("gitlab-session-secret");
      expect(artifact.findings[0].fingerprint).toMatch(/^rr-[a-f0-9]{40}$/);
      expect(postedBodies).toHaveLength(2);
      expect(
        vi
          .mocked(fetchImpl)
          .mock.calls.filter(([url]) =>
            String(url).endsWith("/api/gitlab/action/v1/session/exchange"),
          ),
      ).toHaveLength(2);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("retries a temporary exchange failure but refuses revoked admission", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "reviewrouter-gitlab-review-"));
    const modelOutputPath = join(cwd, "model-output.json");
    let exchanges = 0;
    const fetchImpl = vi.fn(async (url: string | URL) => {
      expect(String(url)).toBe(
        "https://reviewrouter.test/api/gitlab/action/v1/session/exchange",
      );
      exchanges += 1;
      if (exchanges === 1) return new Response(null, { status: 503 });
      return exchanges === 2
        ? jsonResponse({
            protocolVersion: 1,
            sessionToken: "gitlab-session-secret",
            expiresAt: "2026-05-30T12:15:00.000Z",
            repository: "group/project",
          })
        : new Response(null, { status: 403 });
    }) as unknown as typeof fetch;

    try {
      await writeFile(
        modelOutputPath,
        JSON.stringify({
          protocolVersion: 1,
          summaryMarkdown: "Review completed.",
          findings: [],
        }),
      );
      await expect(
        runGitLabReviewCli({
          argv: ["--model-output", modelOutputPath],
          cwd,
          env: {
            REVIEWROUTER_API_URL: "https://reviewrouter.test",
            REVIEWROUTER_ID_TOKEN: "gitlab-id-token",
            REVIEWROUTER_GITLAB_TOKEN: "glpat-test",
            CI_PROJECT_ID: "123",
            CI_PROJECT_PATH: "group/project",
            CI_MERGE_REQUEST_IID: "5",
            CI_COMMIT_SHA: headSha,
          },
          fetchImpl,
          stdout: { write: () => undefined },
        }),
      ).rejects.toThrow("gitlab_control_plane_session_exchange_failed:403");
      expect(exchanges).toBe(3);
      expect(fetchImpl).toHaveBeenCalledTimes(3);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("bounds exchange retries when the server remains unavailable", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 503 }));
    await expect(
      runGitLabReviewCli({
        argv: ["--model-output", "unused.json"],
        env: {
          REVIEWROUTER_API_URL: "https://reviewrouter.test",
          REVIEWROUTER_ID_TOKEN: "gitlab-id-token",
          CI_MERGE_REQUEST_IID: "5",
          CI_COMMIT_SHA: headSha,
        },
        fetchImpl,
        stdout: { write: () => undefined },
      }),
    ).rejects.toThrow("gitlab_control_plane_session_exchange_failed:503");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("does not fall back to an older token when encrypted credential state is broken", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "reviewrouter-gitlab-review-"));
    const modelOutputPath = join(cwd, "model-output.json");
    const fetchImpl = vi.fn(async (url: string | URL) => {
      const href = String(url);
      if (href.endsWith("/api/gitlab/action/v1/session/exchange"))
        return jsonResponse({
          protocolVersion: 1,
          sessionToken: "gitlab-session-secret",
          expiresAt: "2026-05-30T12:15:00.000Z",
          repository: "group/project",
          publisherAccountId: "57",
        });
      if (href.endsWith("/projects/123/secure_files?per_page=100&page=1"))
        return jsonResponse([]);
      throw new Error("unexpected_fetch");
    }) as unknown as typeof fetch;
    try {
      await writeFile(
        modelOutputPath,
        JSON.stringify({
          protocolVersion: 1,
          summaryMarkdown: "Done.",
          findings: [],
        }),
      );
      await expect(
        runGitLabReviewCli({
          argv: ["--model-output", modelOutputPath],
          cwd,
          env: {
            REVIEWROUTER_API_URL: "https://reviewrouter.test",
            REVIEWROUTER_ID_TOKEN: "gitlab-id-token",
            CI_JOB_TOKEN: "ci-job-token",
            REVIEWROUTER_GITLAB_TOKEN: "glpat-legacy",
            REVIEWROUTER_GITLAB_CREDENTIAL_KEY: Buffer.alloc(32, 7).toString(
              "base64url",
            ),
            CI_PROJECT_ID: "123",
            CI_PROJECT_PATH: "group/project",
            CI_MERGE_REQUEST_IID: "5",
            CI_COMMIT_SHA: headSha,
          },
          fetchImpl,
          stdout: { write: () => undefined },
        }),
      ).rejects.toThrow("gitlab_encrypted_publisher_repair_required");
      expect(fetchImpl).toHaveBeenCalledTimes(3);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it.each([
    [
      "the merge request ref path",
      { CI_COMMIT_REF_NAME: "refs/merge-requests/5/head" },
    ],
    [
      "the open merge request list",
      { CI_OPEN_MERGE_REQUESTS: "other/project!3,group/project!5" },
    ],
  ])(
    "falls back to %s when GitLab omits MR env vars",
    async (_label, fallbackEnv) => {
      const cwd = await mkdtemp(join(tmpdir(), "reviewrouter-gitlab-review-"));
      const artifactPath = join(cwd, "reviewrouter-findings.json");
      const modelOutputPath = join(cwd, "model-output.json");
      const runCommand = vi.fn(async (input) => {
        if (input.command !== "git") {
          throw new Error(`unexpected_command:${input.command}`);
        }
        if (input.args[0] === "merge-base") {
          expect(input.args).toEqual(["merge-base", "origin/main", headSha]);
          return { stdout: `${baseSha}\n`, stderr: "" };
        }
        expect(input.args).toEqual([
          "diff",
          "--no-ext-diff",
          "--unified=80",
          baseSha,
          headSha,
          "--",
        ]);
        return {
          stdout: "@@ -1,1 +1,2 @@\n const old = true;\n+const added = true;\n",
          stderr: "",
        };
      });
      const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
        const href = String(url);
        if (
          href ===
          "https://reviewrouter.test/api/gitlab/action/v1/session/exchange"
        ) {
          expect(JSON.parse(String(init?.body))).toMatchObject({
            mergeRequestIid: "5",
            headSha,
          });
          return jsonResponse({
            protocolVersion: 1,
            sessionToken: "gitlab-session-secret",
            expiresAt: "2026-05-30T12:15:00.000Z",
            repository: "group/project",
          });
        }
        if (href.endsWith("/projects/123/merge_requests/5")) {
          return jsonResponse({
            iid: 5,
            project_id: 123,
            source_project_id: 123,
            target_project_id: 123,
            state: "opened",
            sha: headSha,
          });
        }
        if (href.endsWith("/projects/123/merge_requests/5/versions")) {
          return jsonResponse([
            {
              head_commit_sha: headSha,
              base_commit_sha: baseSha,
              start_commit_sha: startSha,
            },
          ]);
        }
        if (
          href.endsWith(
            "/projects/123/merge_requests/5/discussions?per_page=100&page=1",
          )
        ) {
          return jsonResponse([]);
        }
        if (
          href.endsWith("/projects/123/merge_requests/5/diffs?per_page=100")
        ) {
          return jsonResponse([
            {
              old_path: "src/app.ts",
              new_path: "src/app.ts",
              diff: "@@ -1,1 +1,2 @@\n const old = true;\n+const added = true;\n",
            },
          ]);
        }
        if (
          href.endsWith("/projects/123/merge_requests/5/discussions") &&
          init?.method === "POST"
        ) {
          return jsonResponse({
            id: "discussion-1",
            notes: [{ id: 1 }],
          });
        }
        throw new Error(`unexpected_fetch:${href}`);
      }) as unknown as typeof fetch;
      let output = "";

      try {
        await writeFile(
          modelOutputPath,
          JSON.stringify({
            protocolVersion: 1,
            summaryMarkdown: "Review completed.",
            findings: [
              {
                severity: "major",
                title: "Added branch needs guard",
                body: "The added branch should validate input first.",
                path: "src/app.ts",
                startLine: 2,
                endLine: 2,
              },
            ],
          }),
        );

        await runGitLabReviewCli({
          argv: ["--artifact", artifactPath, "--model-output", modelOutputPath],
          cwd,
          env: {
            PATH: process.env.PATH,
            REVIEWROUTER_API_URL: "https://reviewrouter.test",
            REVIEWROUTER_ID_TOKEN: "gitlab-id-token",
            REVIEWROUTER_ID_TOKEN_AUDIENCE: "reviewrouter",
            REVIEWROUTER_GITLAB_TOKEN: "glpat-test",
            REVIEWROUTER_GITLAB_API_BASE_URL: "https://gitlab.test/api/v4",
            CI_PROJECT_ID: "123",
            CI_PROJECT_PATH: "group/project",
            ...fallbackEnv,
            CI_DEFAULT_BRANCH: "main",
            CI_COMMIT_SHA: headSha,
          },
          fetchImpl,
          runCommand,
          now: new Date("2026-05-30T12:00:00.000Z"),
          stdout: { write: (chunk) => (output += chunk) },
        });

        const result = JSON.parse(output) as {
          readonly status: string;
          readonly inlineCommentCount: number;
        };
        expect(result.status).toBe("published");
        expect(result.inlineCommentCount).toBe(1);
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    },
  );

  it("includes redacted stderr when the Codex command fails", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "reviewrouter-gitlab-review-"));
    const diffPath = join(cwd, "diff.patch");
    const codexCommandPath = join(cwd, "codex-fail.sh");
    const openAiApiKey = "sk-test-secret-openai-key";

    try {
      await writeFile(diffPath, `@@ -1,1 +1,2 @@\n+${"x".repeat(1_000_000)}\n`);
      await writeFile(
        codexCommandPath,
        [
          "#!/bin/sh",
          "exec 0<&-",
          "sleep 0.1",
          'echo "codex diagnostic: $OPENAI_API_KEY" >&2',
          "exit 1",
          "",
        ].join("\n"),
      );
      await chmod(codexCommandPath, 0o700);

      await expect(
        runGitLabReviewCli({
          argv: ["--diff-file", diffPath, "--skip-publish"],
          cwd,
          env: {
            PATH: process.env.PATH,
            OPENAI_API_KEY: openAiApiKey,
            REVIEWROUTER_CODEX_COMMAND: codexCommandPath,
            CI_PROJECT_PATH: "group/project",
            CI_COMMIT_SHA: headSha,
          },
          stdout: { write: () => undefined },
        }),
      ).rejects.toThrow(
        /gitlab_review_command_failed:.*codex diagnostic: \[redacted:OPENAI_API_KEY\]/,
      );
    } catch (error) {
      expect(String(error)).not.toContain(openAiApiKey);
      throw error;
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("does not pass the GitLab publisher token to the model process", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "reviewrouter-gitlab-review-"));
    const diffPath = join(cwd, "diff.patch");
    const codexCommandPath = join(cwd, "codex-env.sh");
    vi.stubEnv("REVIEWROUTER_GITLAB_TOKEN", "glpat-parent-test-secret");
    vi.stubEnv("REVIEWROUTER_GITLAB_CREDENTIAL_KEY", "test-parent-key");
    try {
      await writeFile(diffPath, "+example\n");
      await writeFile(
        codexCommandPath,
        [
          "#!/bin/sh",
          'test -z "${REVIEWROUTER_GITLAB_TOKEN+x}" || exit 9',
          'test -z "${REVIEWROUTER_GITLAB_CREDENTIAL_KEY+x}" || exit 9',
          'while [ "$#" -gt 0 ]; do',
          '  if [ "$1" = "--output-last-message" ]; then shift; output="$1"; break; fi',
          "  shift",
          "done",
          "cat >/dev/null",
          `printf '%s' '{"protocolVersion":1,"summaryMarkdown":"Review completed.","findings":[]}' > "$output"`,
          "",
        ].join("\n"),
      );
      await chmod(codexCommandPath, 0o700);
      await expect(
        runGitLabReviewCli({
          argv: ["--diff-file", diffPath, "--skip-publish"],
          cwd,
          env: {
            PATH: process.env.PATH,
            REVIEWROUTER_GITLAB_TOKEN: "glpat-input-test-secret",
            REVIEWROUTER_GITLAB_CREDENTIAL_KEY: "test-input-key",
            REVIEWROUTER_CODEX_COMMAND: codexCommandPath,
            CI_PROJECT_PATH: "group/project",
            CI_COMMIT_SHA: headSha,
          },
          stdout: { write: () => undefined },
        }),
      ).resolves.toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}
