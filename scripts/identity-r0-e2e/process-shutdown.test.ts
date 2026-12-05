import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { actualWebFailure } from "./src/actual-web-evidence.ts";
import { start } from "./src/process.ts";

async function stopFixture(
  script: string,
  beforeStop: "exit" | "ready",
  termination: "signal" | "next" | "worker" = "signal",
): Promise<unknown> {
  const directory = await mkdtemp(join(tmpdir(), "rr-identity-stop-"));
  const log = join(directory, "child.log");
  try {
    const owner = await start(
      process.execPath,
      ["--eval", script],
      directory,
      log,
      process.env,
      termination,
    );
    let reason: unknown;
    try {
      if (beforeStop === "exit") {
        if (owner.child.exitCode === null && owner.child.signalCode === null)
          await once(owner.child, "exit");
      } else {
        const deadline = performance.now() + 3_000;
        while (!(await readFile(log, "utf8")).includes("ready\n")) {
          if (performance.now() >= deadline)
            throw new Error("shutdown fixture did not signal readiness");
          await delay(20);
        }
      }
    } finally {
      await owner.stop().catch((error: unknown) => {
        reason = error;
      });
    }
    return reason;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe.skipIf(process.platform !== "linux")(
  "owned process stop evidence",
  () => {
    it("rejects numeric 143 from the generic worker after its own TERM", async () => {
      const reason = await stopFixture(
        'process.on("SIGTERM", () => process.exit(143)); setInterval(() => {}, 60_000); console.log("ready");',
        "ready",
      );
      expect(actualWebFailure("cleanup", reason).code).toBe(
        "process-shutdown-failed",
      );
      expect(actualWebFailure("cleanup", reason).processStop).toEqual({
        exitCode: 143,
        signalCode: null,
        wasRunning: true,
        sentTermination: true,
        groupDrained: true,
        forcedKill: false,
      });
    });

    it(
      "accepts a running worker wrapper that exits 143 after TERM and drains",
      async () => {
        const reason = await stopFixture(
          'process.on("SIGTERM", () => process.exit(143)); setInterval(() => {}, 60_000); console.log("ready");',
          "ready",
          "worker",
        );
        expect(reason).toBeUndefined();
      },
    );

    it("rejects a prior 143 even for a mode that allows an owned TERM exit", async () => {
      const reason = await stopFixture("process.exit(143)", "exit", "next");
      expect(actualWebFailure("cleanup", reason).code).toBe(
        "process-shutdown-failed",
      );
      expect(actualWebFailure("cleanup", reason).processStop).toEqual({
        exitCode: 143,
        signalCode: null,
        wasRunning: false,
        sentTermination: false,
        groupDrained: true,
        forcedKill: false,
      });
    });

    it("rejects forced termination even when it drains the process group", async () => {
      const reason = await stopFixture(
        'process.on("SIGTERM", () => {}); setInterval(() => {}, 60_000); console.log("ready");',
        "ready",
      );
      expect(actualWebFailure("cleanup", reason).code).toBe(
        "process-forced-termination",
      );
      expect(actualWebFailure("cleanup", reason).processStop).toEqual({
        exitCode: null,
        signalCode: "SIGKILL",
        wasRunning: true,
        sentTermination: true,
        groupDrained: true,
        forcedKill: true,
      });
    }, 20_000);

    it("does not serialize process facts from an unowned error", () => {
      const error = Object.assign(
        new Error("R0 child reported unsuccessful shutdown"),
        { facts: { exitCode: 143, privateData: "must-not-be-published" } },
      );
      const report = actualWebFailure("cleanup", error);
      expect(report.code).toBe("process-shutdown-failed");
      expect(report.processStop).toBeUndefined();
      expect(JSON.stringify(report)).not.toContain("must-not-be-published");
    });
  },
);
