import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { createSettledLoadCaseRunner } from "./case-settlement";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("load case settlement ownership", () => {
  it("allows consecutive healthy cases with their original callback deadlines", async () => {
    const runner = createSettledLoadCaseRunner();
    const run = vi.fn(async (_deadline: number) => {
      void _deadline;
    });
    await runner.run(new AbortController().signal, () => run(1000));
    await runner.run(new AbortController().signal, () => run(2000));
    expect(run.mock.calls).toEqual([[1000], [2000]]);
    await runner.settle();
  });

  it("blocks another fixture and keeps teardown pending until the original cleanup settles", async () => {
    const runner = createSettledLoadCaseRunner();
    const work = deferred(),
      cleanup = deferred(),
      cleanupStarted = deferred();
    const first = runner.run(new AbortController().signal, async () => {
      try {
        await work.promise;
      } finally {
        cleanupStarted.resolve();
        await cleanup.promise;
      }
    });
    const otherFixture = vi.fn(async () => {});
    await expect(
      runner.run(new AbortController().signal, otherFixture),
    ).rejects.toThrow("relay_load_previous_case_not_settled");
    const onSettled = vi.fn();
    const teardown = runner.settle().then(onSettled);
    work.resolve();
    await cleanupStarted.promise;
    expect(onSettled).not.toHaveBeenCalled();
    await expect(
      runner.run(new AbortController().signal, otherFixture),
    ).rejects.toThrow("relay_load_previous_case_not_settled");
    cleanup.resolve();
    await Promise.all([first, teardown]);
    expect(onSettled).toHaveBeenCalledOnce();
    expect(otherFixture).not.toHaveBeenCalled();
    await runner.run(new AbortController().signal, otherFixture);
    expect(otherFixture).toHaveBeenCalledOnce();
  });

  it("keeps later offers blocked after timeout, including after late cleanup settlement", async () => {
    const runner = createSettledLoadCaseRunner();
    const controller = new AbortController();
    const work = deferred(),
      cleanup = deferred(),
      started = deferred();
    const first = runner.run(controller.signal, async () => {
      started.resolve();
      try {
        await work.promise;
      } finally {
        await cleanup.promise;
      }
    });
    await started.promise;
    controller.abort(new Error("fixture_case_timeout"));
    const otherFixture = vi.fn(async () => {});
    await expect(
      runner.run(new AbortController().signal, otherFixture),
    ).rejects.toThrow("relay_load_suite_stopped_after_timeout_or_cancel");
    const teardown = runner.settle();
    work.resolve();
    cleanup.resolve();
    await Promise.all([first, teardown]);
    await expect(
      runner.run(new AbortController().signal, otherFixture),
    ).rejects.toThrow("relay_load_suite_stopped_after_timeout_or_cancel");
    expect(otherFixture).not.toHaveBeenCalled();
  });

  it("observes a late framework timeout after the callback already settled", async () => {
    const runner = createSettledLoadCaseRunner();
    const controller = new AbortController();
    await runner.run(controller.signal, async () => {});
    controller.abort(new Error("fixture_late_timeout"));
    const otherFixture = vi.fn(async () => {});
    await expect(
      runner.run(new AbortController().signal, otherFixture),
    ).rejects.toThrow("relay_load_suite_stopped_after_timeout_or_cancel");
    expect(otherFixture).not.toHaveBeenCalled();
  });

  it.each(["before", "after"] as const)(
    "does not enter a fixture cancelled %s its callback was scheduled",
    async (when) => {
      const runner = createSettledLoadCaseRunner();
      const controller = new AbortController();
      const fixture = vi.fn(async () => {});
      if (when === "before") controller.abort();
      const result = runner.run(controller.signal, fixture);
      if (when === "after") controller.abort();
      await expect(result).rejects.toThrow(
        "relay_load_suite_stopped_after_timeout_or_cancel",
      );
      await runner.settle();
      await expect(
        runner.run(new AbortController().signal, fixture),
      ).rejects.toThrow("relay_load_suite_stopped_after_timeout_or_cancel");
      expect(fixture).not.toHaveBeenCalled();
    },
  );

  it("preserves the original failure while teardown still awaits cleanup", async () => {
    const runner = createSettledLoadCaseRunner();
    const cleanup = deferred(),
      cleanupStarted = deferred();
    const original = new Error("fixture_original_failure");
    const first = runner.run(new AbortController().signal, async () => {
      try {
        throw original;
      } finally {
        cleanupStarted.resolve();
        await cleanup.promise;
      }
    });
    const rejected = expect(first).rejects.toBe(original);
    await cleanupStarted.promise;
    const onSettled = vi.fn();
    const teardown = runner.settle().then(onSettled);
    await Promise.resolve();
    expect(onSettled).not.toHaveBeenCalled();
    cleanup.resolve();
    await Promise.all([rejected, teardown]);
    expect(onSettled).toHaveBeenCalledOnce();
  });
});

describe("actual Vitest load adapter", () => {
  it.each(["healthy", "timeout"] as const)(
    "keeps %s case scheduling and awaited teardown with a mocked workload",
    async (mode) => {
      await mkdir("tmp", { recursive: true });
      const directory = await mkdtemp(path.resolve("tmp/relay-adapter-test-"));
      try {
        const trace = path.join(directory, "trace.jsonl");
        const stub = path.join(directory, "runner.ts");
        const adapter = path.resolve(
          "scripts/review-relay-scalability/scalability.e2e.test.ts",
        );
        const output = path.join(directory, "results.json");
        await writeFile(
          stub,
          `
import { appendFileSync } from "node:fs";
const record = (event: string, reviews: number, extra: Record<string, unknown> = {}) => appendFileSync(${JSON.stringify(trace)}, JSON.stringify({ event, reviews, ...extra }) + "\\n");
export const relayLoadCases = [1, 2].map(reviews => ({ reviews, name: "fixture " + reviews, timeoutMs: ${mode === "timeout" ? 25 : 20_000} }));
export async function runScalabilityCase(reviews: number, framework: string, deadline: number): Promise<void> {
  record("start", reviews, { framework, deadlineRemainingMs: deadline - performance.now() });
  try { await new Promise<void>(resolve => setTimeout(resolve, ${mode === "timeout" ? 100 : 1})); }
  finally {
    record("cleanup_start", reviews);
    await new Promise<void>(resolve => setTimeout(resolve, ${mode === "timeout" ? 100 : 1}));
    record("cleanup_done", reviews);
  }
}
`,
        );
        await writeFile(
          path.join(directory, "adapter.test.ts"),
          `
import { afterAll } from "vitest";
import { appendFileSync, readFileSync } from "node:fs";
type TraceEvent = { event: string; reviews?: number };
// Registered first: the adapter's later afterAll must settle before this one.
afterAll(() => {
  const events = readFileSync(${JSON.stringify(trace)}, "utf8").trim().split("\\n").map((line: string) => JSON.parse(line) as TraceEvent);
  if (events.filter(x => x.event === "start").length !== events.filter(x => x.event === "cleanup_done").length) throw new Error("fixture_cleanup_not_settled");
  appendFileSync(${JSON.stringify(trace)}, JSON.stringify({event:"teardown_done"}) + "\\n");
});
await import(${JSON.stringify(adapter)});
`,
        );
        await writeFile(
          path.join(directory, "vitest.config.mts"),
          `export default {
  resolve: { alias: [{ find: "./runner", replacement: ${JSON.stringify(stub)} }] },
  test: { include: ["adapter.test.ts"], maxWorkers: 1, fileParallelism: false }
};\n`,
        );
        const env = {
          ...process.env,
          REVIEW_ROUTER_RELAY_SCALABILITY_E2E: "1",
          REVIEW_ROUTER_TEST_DATABASE_URL: "",
          REVIEW_ROUTER_ACTION_SOURCE_DIR: "",
          DATABASE_URL: "",
        };
        const execute = promisify(execFile);
        let exitCode = 0;
        try {
          await execute(
            process.execPath,
            [
              "--max-old-space-size=512",
              path.resolve("node_modules/vitest/vitest.mjs"),
              "run",
              "--root",
              directory,
              "--config",
              path.join(directory, "vitest.config.mts"),
              "--maxWorkers=1",
              "--no-file-parallelism",
              "--reporter=json",
              "--outputFile",
              output,
            ],
            { env, encoding: "utf8", timeout: 10_000 },
          );
        } catch (error) {
          const code = (error as { code?: unknown }).code;
          if (typeof code !== "number") throw error;
          exitCode = code;
        }
        const report = JSON.parse(await readFile(output, "utf8"));
        const events = (await readFile(trace, "utf8"))
          .trim()
          .split("\n")
          .map(
            (line) =>
              JSON.parse(line) as {
                event: string;
                reviews?: number;
                framework?: string;
              },
          );
        expect(exitCode).toBe(mode === "healthy" ? 0 : 1);
        expect(report).toMatchObject({
          numPassedTests: mode === "healthy" ? 2 : 0,
          numFailedTests: mode === "healthy" ? 0 : 2,
          numPendingTests: 0,
        });
        expect(
          events
            .filter((event) => event.event === "start")
            .map((event) => event.reviews),
        ).toEqual(mode === "healthy" ? [1, 2] : [1]);
        expect(events.at(-1)).toEqual({ event: "teardown_done" });
        expect(
          events.filter((event) => event.event === "cleanup_done"),
        ).toHaveLength(mode === "healthy" ? 2 : 1);
        if (mode === "timeout")
          expect(JSON.stringify(report)).toContain(
            "relay_load_suite_stopped_after_timeout_or_cancel",
          );
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
  );
});
