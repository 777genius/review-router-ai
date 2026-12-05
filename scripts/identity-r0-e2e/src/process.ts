import assert from "node:assert/strict";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { open, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

const execute = promisify(execFile);

export async function command(
  executable: string,
  args: readonly string[],
  cwd: string,
  log: string,
  environment: NodeJS.ProcessEnv = process.env,
  timeout = 180_000,
  signal?: AbortSignal,
): Promise<string> {
  try {
    const result = await execute(executable, [...args], {
      cwd,
      env: environment,
      encoding: "utf8",
      timeout,
      maxBuffer: 1_048_576,
      ...(signal === undefined ? {} : { signal }),
    });
    await writeFile(log, result.stdout + result.stderr, { mode: 0o600 });
    return result.stdout + result.stderr;
  } catch (error) {
    // Do not serialize exec errors: their pipes may contain protocol material.
    const captured = (key: "stdout" | "stderr"): string => {
      if (typeof error !== "object" || error === null) return "";
      const value: unknown = Reflect.get(error, key);
      return typeof value === "string" ? value : "";
    };
    await writeFile(
      log,
      (captured("stdout") + captured("stderr")).slice(0, 1_048_576),
      { mode: 0o600 },
    );
    throw new Error("R0 native prerequisite command failed", { cause: error });
  }
}

export interface OwnedProcess {
  readonly child: ChildProcess;
  stop(): Promise<void>;
}

export interface OwnedProcessStopFacts {
  readonly exitCode: number | null;
  readonly signalCode: NodeJS.Signals | null;
  readonly wasRunning: boolean;
  readonly sentTermination: boolean;
  readonly groupDrained: boolean;
  readonly forcedKill: boolean;
}

class OwnedProcessStopError extends Error {
  readonly facts: OwnedProcessStopFacts;

  constructor(message: string, facts: OwnedProcessStopFacts) {
    super(message);
    this.facts = facts;
  }
}

export function ownedProcessStopFacts(
  error: unknown,
): OwnedProcessStopFacts | undefined {
  return error instanceof OwnedProcessStopError ? error.facts : undefined;
}

export async function start(
  executable: string,
  args: readonly string[],
  cwd: string,
  log: string,
  environment: NodeJS.ProcessEnv,
  termination: "signal" | "keycloak" | "next" | "worker" = "signal",
): Promise<OwnedProcess> {
  const output = await open(log, "wx", 0o600);
  let child: ChildProcess;
  let closed = false;
  try {
    child = spawn(executable, [...args], {
      cwd,
      env: environment,
      detached: true,
      stdio: ["ignore", output.fd, output.fd],
    });
    child.once("close", () => {
      closed = true;
    });
    await new Promise<void>((resolve, reject) => {
      child.once("spawn", resolve);
      child.once("error", reject);
    });
  } finally {
    await output.close();
  }
  assert.ok(child.pid !== undefined);
  const pid = child.pid;
  const signal = (name: NodeJS.Signals): boolean => {
    try {
      process.kill(-pid, name);
      return true;
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ESRCH")
        return false;
      throw error;
    }
  };
  const groupExists = (): boolean => {
    try {
      process.kill(-pid, 0);
      return true;
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ESRCH")
        return false;
      throw error;
    }
  };
  const drain = async (budget: number): Promise<boolean> => {
    const deadline = performance.now() + budget;
    while (true) {
      if (closed && !groupExists()) return true;
      const remaining = deadline - performance.now();
      if (remaining <= 0) return false;
      await delay(Math.min(100, remaining));
    }
  };
  return {
    child,
    async stop() {
      // This Linux-only fixture owns the detached process group, including the
      // real Next server. No unrelated PID is selected.
      const wasRunning = child.exitCode === null && child.signalCode === null;
      const sentTermination = signal("SIGTERM");
      // A successful leader exit does not prove its descendants have stopped.
      let groupDrained = await drain(10_000);
      let forcedKill = false;
      const failure = (message: string) =>
        new OwnedProcessStopError(message, {
          exitCode: child.exitCode,
          signalCode: child.signalCode,
          wasRunning,
          sentTermination,
          groupDrained,
          forcedKill,
        });
      if (!groupDrained) {
        forcedKill = signal("SIGKILL");
        groupDrained = await drain(5_000);
        if (!groupDrained)
          throw failure("R0 owned process group did not terminate");
        throw failure(
          "R0 child required forced termination; cleanup was incomplete",
        );
      }
      // The pinned Keycloak trap, Next server and pnpm worker wrapper may return
      // 143 after our TERM. Explicit modes never accept a prior exit or live group.
      const expectedTermination =
        wasRunning &&
        sentTermination &&
        (child.signalCode === "SIGTERM" ||
          ((termination === "keycloak" ||
            termination === "next" ||
            termination === "worker") &&
            child.exitCode === 143));
      if (child.exitCode !== 0 && !expectedTermination)
        throw failure("R0 child reported unsuccessful shutdown");
    },
  };
}

export async function ready(
  url: string,
  processOwner: OwnedProcess,
  signal?: AbortSignal,
  timeout = 120_000,
): Promise<void> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    signal?.throwIfAborted();
    assert.equal(
      processOwner.child.exitCode,
      null,
      "R0 process exited before readiness",
    );
    assert.equal(processOwner.child.signalCode, null);
    try {
      const response = await fetch(url, {
        signal:
          signal === undefined
            ? AbortSignal.timeout(2_000)
            : AbortSignal.any([signal, AbortSignal.timeout(2_000)]),
      });
      await response.body?.cancel();
      if (response.ok) return;
    } catch {
      // Start-up has one bounded deadline; an unavailable port is never PASS.
    }
    await delay(250);
  }
  throw new Error("R0 native process did not become ready");
}
