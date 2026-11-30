import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

export interface CapturedPhase {
  readonly name: string;
  readonly exitCode: number | null;
  readonly signalCode: string | null;
  readonly durationMs: number;
  readonly logBytes: number;
  readonly captureComplete: boolean;
  readonly logSha256: string;
  readonly unexpectedDescendants: boolean;
  readonly timedOut: boolean;
  readonly overflow: boolean;
  readonly forcedKill: boolean;
  readonly groupDrained: boolean;
  readonly log?: string;
}

/** Closed CI process owner; runtime logs are never copied into public evidence. */
export async function capturePhase(input: {
  readonly name: string;
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly budgetMs: number;
  readonly privateOutput?: boolean;
}): Promise<{ phase: CapturedPhase; output: string }> {
  assert.match(input.name, /^[a-z0-9-]{1,80}$/u);
  const limit = 262_144;
  // Only the real Web phase owns a GitLab container requiring joined cleanup.
  const terminationGraceMs =
    input.name === "actual-web-and-worker" ? 300_000 : 5_000;
  const before = performance.now();
  const chunks: Buffer[] = [];
  let bytes = 0;
  let timedOut = false;
  let overflow = false;
  let forcedKill = false;
  let closed = false;
  let spawnFailed = false;
  let unexpectedDescendants = false;
  const child = spawn(input.executable, [...input.args], {
    cwd: input.cwd,
    env: input.environment,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const signal = (name: NodeJS.Signals): void => {
    if (child.pid === undefined) return;
    try {
      process.kill(-child.pid, name);
    } catch (error) {
      assert.ok(
        error instanceof Error && "code" in error && error.code === "ESRCH",
      );
    }
  };
  const exists = (): boolean => {
    if (child.pid === undefined) return false;
    try {
      process.kill(-child.pid, 0);
      return true;
    } catch (error) {
      assert.ok(
        error instanceof Error && "code" in error && error.code === "ESRCH",
      );
      return false;
    }
  };
  let killTimer: ReturnType<typeof setTimeout> | undefined;
  const terminate = (): void => {
    if (killTimer !== undefined) return;
    signal("SIGTERM");
    killTimer = setTimeout(() => {
      if (!closed || exists()) {
        forcedKill = true;
        signal("SIGKILL");
      }
    }, terminationGraceMs);
  };
  const receive = (value: Buffer): void => {
    const remaining = Math.max(0, limit - bytes);
    if (remaining) chunks.push(value.subarray(0, remaining));
    bytes += value.length;
    if (bytes > limit && !overflow) {
      overflow = true;
      terminate();
    }
  };
  child.stdout.on("data", receive);
  child.stderr.on("data", receive);
  const timeout = setTimeout(() => {
    timedOut = true;
    terminate();
  }, input.budgetMs);
  let lastTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      child.once("error", () => {
        spawnFailed = true;
        resolve();
      });
      child.once("close", () => {
        closed = true;
        resolve();
      });
      lastTimer = setTimeout(
        () => {
          forcedKill = true;
          signal("SIGKILL");
          reject(new Error("actual_host_ci_process_did_not_close"));
        },
        input.budgetMs + terminationGraceMs + 10_000,
      );
    });
    clearTimeout(timeout);
    // A successful leader is insufficient: every member of its owned group
    // must have exited without a later forced cleanup.
    const deadline = performance.now() + 5_000;
    while (exists() && performance.now() < deadline) await delay(25);
    if (exists()) {
      unexpectedDescendants = true;
      terminate();
      const drain = performance.now() + terminationGraceMs + 5_000;
      while (exists() && performance.now() < drain) await delay(25);
      if (exists()) {
        forcedKill = true;
        signal("SIGKILL");
        const killed = performance.now() + 5_000;
        while (exists() && performance.now() < killed) await delay(25);
      }
    }
  } finally {
    clearTimeout(timeout);
    if (lastTimer !== undefined) clearTimeout(lastTimer);
    if (killTimer !== undefined) clearTimeout(killTimer);
  }
  const captured = Buffer.concat(chunks);
  let validUtf8 = true;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(captured);
  } catch {
    validUtf8 = false;
  }
  const output = captured.toString("utf8");
  const groupDrained = !exists();
  const phase: CapturedPhase = {
    name: input.name,
    exitCode: child.exitCode,
    signalCode: child.signalCode,
    durationMs: Math.round(performance.now() - before),
    logBytes: bytes,
    captureComplete: closed && !spawnFailed && !overflow && validUtf8,
    logSha256: createHash("sha256").update(captured).digest("hex"),
    unexpectedDescendants,
    timedOut,
    overflow,
    forcedKill,
    groupDrained,
    ...(input.privateOutput === true ? {} : { log: output }),
  };
  return { phase, output };
}
