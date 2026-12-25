import { execFileSync } from "node:child_process";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  reviewActionV2PublishedProtocolVersion,
  reviewActionV2PublishedSchemaDigest,
} from "@reviewrouter/protocol-review-action-v2";
import { runGitLabManagedReviewProcess } from "./gitlab-managed-review-process";

const enabled = process.env.GITLAB_MANAGED_REVIEW_PROCESS_TEST === "1";
if (enabled && (process.platform !== "linux" || process.getuid?.() !== 0))
  throw new Error("gitlab_managed_review_process_test_requires_linux_root");

describe.skipIf(!enabled)("protected GitLab managed process", () => {
  it("clones exact revisions and relays renewal without exposing job secrets to the engine", async () => {
    const engine = "/usr/local/lib/reviewrouter-gitlab-engine.cjs";
    if (await stat(engine).catch(() => null))
      throw new Error("gitlab_managed_review_test_engine_already_exists");
    const liveBuilds =
      process.env.GITLAB_MANAGED_REVIEW_PROCESS_LIVE_BUILDS === "1"
        ? process.env.CI_BUILDS_DIR
        : undefined;
    if (process.env.GITLAB_MANAGED_REVIEW_PROCESS_LIVE_BUILDS && !liveBuilds)
      throw new Error("gitlab_managed_review_test_builds_missing");
    const root = await mkdtemp(
      join(liveBuilds ?? tmpdir(), "TEST-gitlab-managed-"),
    );
    const builds = liveBuilds ?? join(root, "builds");
    const project = join(liveBuilds ? root : builds, "project");
    const fileVariables = join(liveBuilds ? root : builds, "project.tmp");
    const diagnostic = join("/tmp", `${root.split("/").pop()}-diagnostic`);
    const git = (...args: string[]) =>
      execFileSync("/usr/bin/git", args, {
        cwd: project,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }).trim();
    const script = `
      const fail = reason => { require('fs').writeFileSync(${JSON.stringify(diagnostic)}, reason); process.exit(2); };
      process.on('message', message => {
        if (message.type === 'sandbox-probe') {
          if (!process.env.REVIEWROUTER_GITLAB_SANDBOX_ROOT) fail('missing-sandbox-root');
          process.send({type:'sandbox-ready',version:1});
        } else if (message.type === 'start') {
          if (process.getuid() !== 65534 || process.getgid() !== 65534 ||
              process.getgroups().some(group => group !== 65534)) fail('identity-or-groups');
          if (!/^NoNewPrivs:\\s+1$/m.test(require('fs').readFileSync('/proc/self/status', 'utf8'))) fail('no-new-privileges');
          if (process.env.CI_JOB_TOKEN || JSON.stringify(message).includes('synthetic-job-secret') ||
              JSON.stringify(message).includes('synthetic-oidc-secret')) fail('secret-in-message');
          if (require('fs').readFileSync('file.txt', 'utf8') !== 'head') fail('checkout');
          for (const secret of ${JSON.stringify([join(project, "runner-secret"), join(fileVariables, "secret")])}) {
            try { require('fs').readFileSync(secret); fail('secret-readable'); }
            catch (error) { if (error.code !== 'EACCES') fail('unexpected-read-error'); }
          }
          process.send({type:'renew',id:1,input:{authorizationId:'run',authorizationToken:'old-capability',mutationEpoch:'1',idempotencyKey:'idem',renewalRequestId:'renew',requestedTtlMs:30000}});
        } else if (message.type === 'renew-result') {
          if (!message.ok || message.value.result.authorizationToken !== 'new-capability') process.exit(3);
          process.send({type:'result',result:{outcome:'completed',publicationReceipt:{publicationAttemptId:'attempt',canonicalReceiptSetHash:'a'.repeat(64)}}});
        }
      });
    `;
    try {
      await writeFile(engine, script, { mode: 0o644, flag: "wx" });
      await chmod(root, 0o755);
      await mkdir(project, { recursive: true, mode: 0o777 });
      await mkdir(fileVariables, { mode: 0o777 });
      if (!liveBuilds) await chmod(builds, 0o777);
      await chmod(project, 0o777);
      await chmod(fileVariables, 0o777);
      const buildsMode = (await stat(builds)).mode & 0o7777;
      await writeFile(join(project, "runner-secret"), "synthetic", {
        mode: 0o666,
      });
      await writeFile(join(fileVariables, "secret"), "synthetic", {
        mode: 0o666,
      });
      git("init", "--quiet", "-b", "main");
      await writeFile(join(project, "file.txt"), "base");
      git("add", "file.txt");
      git(
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        "commit",
        "--quiet",
        "-m",
        "base",
      );
      const base = git("rev-parse", "HEAD");
      await writeFile(join(project, "file.txt"), "head");
      git("add", "file.txt");
      git(
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        "commit",
        "--quiet",
        "-m",
        "head",
      );
      const head = git("rev-parse", "HEAD");
      git("update-ref", "refs/remotes/reviewrouter/target", base);
      git("update-ref", "refs/remotes/reviewrouter/mr-head", head);
      let renewalCalls = 0;
      const fetchImpl: typeof fetch = async (_url, init) => {
        renewalCalls++;
        const body = JSON.parse(String(init?.body));
        expect(body).toMatchObject({
          idToken: "synthetic-oidc-secret",
          jobToken: "synthetic-job-secret",
          authorizationId: "run",
        });
        return Response.json({
          protocolVersion: reviewActionV2PublishedProtocolVersion,
          schemaDigest: reviewActionV2PublishedSchemaDigest,
          serverTime: new Date().toISOString(),
          result: {
            status: "renewed",
            authorizationId: "run",
            authorizationToken: "new-capability",
            mutationEpoch: "1",
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          },
        });
      };
      const input = {
        cwd: project,
        buildsDirectory: builds,
        apiUrl: "https://reviewrouter.example",
        audience: "reviewrouter",
        repository: "group/project",
        requestId: `review-request-${"d".repeat(64)}`,
        idToken: "synthetic-oidc-secret",
        jobToken: "synthetic-job-secret",
        revision: {
          mergeRequestIid: "5",
          headSha: head,
          targetBranch: "main",
          targetSha: base,
          mergeBaseSha: base,
        },
        authorization: {
          status: "authorized",
          authorizationId: "run",
          authorizationToken: "old-capability",
          mutationEpoch: "1",
        } as never,
        runtimeConfig: { protocolVersion: 1, configVersion: 1, runtimeEnv: {} },
        fetchImpl,
      } satisfies Parameters<typeof runGitLabManagedReviewProcess>[0];
      const result = await runGitLabManagedReviewProcess(input).catch(
        async (error: unknown) => {
          const detail = await readFile(diagnostic, "utf8").catch(
            () => "no-diagnostic",
          );
          throw new Error(`managed process failed: ${detail}`, {
            cause: error,
          });
        },
      );
      expect(result).toEqual({ outcome: "completed" });
      expect(renewalCalls).toBe(1);
      expect(await readFile(join(project, "file.txt"), "utf8")).toBe("head");
      expect((await stat(builds)).mode & 0o7777).toBe(buildsMode & ~0o077);
      await writeFile(
        engine,
        `process.on('message', message => {
        if (message.type === 'start') require('fs').writeFileSync(${JSON.stringify(diagnostic)}, 'capability_received');
        else process.send({type:'error'});
      });`,
      );
      await expect(runGitLabManagedReviewProcess(input)).rejects.toThrow(
        "gitlab_review_engine_isolation_unavailable",
      );
      await expect(readFile(diagnostic, "utf8")).rejects.toMatchObject({
        code: "ENOENT",
      });
      expect(renewalCalls).toBe(1);
    } finally {
      await rm(engine, { force: true });
      await rm(diagnostic, { force: true });
      await rm(root, { recursive: true, force: true });
    }
  });
});
