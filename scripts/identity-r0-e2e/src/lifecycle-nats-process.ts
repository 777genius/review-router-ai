// TEST ownership profile adapted from pinned Identity5b518 native-nats-process.ts.
import assert from "node:assert/strict";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

const execute = promisify(execFile);
const archiveName = "nats-server-v2.15.3-linux-amd64";
const archiveDigest =
  "32e18c1e78d7ef4f86e483070eef3abb2647c3d4d67e29668077c7ad81da0797";
const archiveBytes = 7_379_211;

export interface NativeNatsProcess {
  readonly address: string;
  readonly assertRunning: () => void;
  readonly stop: () => Promise<void>;
}

/** Fetches only the pinned official binary into a new owned TEST directory. */
async function prepare(
  directory: string,
  signal: AbortSignal,
): Promise<string> {
  assert.equal(process.platform, "linux");
  assert.equal(process.arch, "x64");
  const response = await fetch(
    `https://github.com/nats-io/nats-server/releases/download/v2.15.3/${archiveName}.tar.gz`,
    { signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]) },
  );
  assert.equal(response.status, 200, "Pinned NATS release must be available");
  const archive = Buffer.from(await response.arrayBuffer());
  assert.equal(
    archive.byteLength,
    archiveBytes,
    "Native NATS archive size differs",
  );
  assert.equal(
    createHash("sha256").update(archive).digest("hex"),
    archiveDigest,
  );
  const path = join(directory, "nats-server.tar.gz");
  await writeFile(path, archive, { flag: "wx", mode: 0o600 });
  await execute(
    "tar",
    [
      "-xzf",
      path,
      "-C",
      directory,
      "--strip-components=1",
      `${archiveName}/nats-server`,
    ],
    { timeout: 10_000, maxBuffer: 65_536, signal },
  );
  const binary = join(directory, "nats-server");
  const stat = await lstat(binary);
  assert.ok(
    stat.isFile() && !stat.isSymbolicLink() && (stat.mode & 0o111) !== 0,
  );
  const version = await execute(binary, ["-v"], {
    timeout: 5_000,
    maxBuffer: 4_096,
    signal,
  });
  assert.equal(version.stdout.trim(), "nats-server: v2.15.3");
  return binary;
}

function signalGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    process.kill(-pid, signal);
    return true;
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ESRCH"
    ) {
      return false;
    }
    throw new Error("Native NATS group observation failed", { cause: error });
  }
}

async function drain(
  pid: number,
  closed: () => boolean,
  milliseconds: number,
): Promise<boolean> {
  const deadline = performance.now() + milliseconds;
  while (!closed() || signalGroup(pid, 0)) {
    if (performance.now() >= deadline) {
      return false;
    }
    await delay(25);
  }
  return true;
}

async function terminate(
  child: ChildProcess,
  pid: number,
  closed: () => boolean,
  completion: Promise<{
    readonly code: number | null;
    readonly signal: NodeJS.Signals | null;
  }>,
): Promise<void> {
  const requested =
    child.exitCode === null &&
    child.signalCode === null &&
    signalGroup(pid, "SIGTERM");
  if (!(await drain(pid, closed, 10_000))) {
    signalGroup(pid, "SIGKILL");
    await drain(pid, closed, 5_000);
    throw new Error("Native NATS required forced termination");
  }
  assert.ok(requested, "Native NATS must survive until its owner's shutdown");
  assert.deepEqual(
    await completion,
    { code: 0, signal: null },
    "NATS must close its owned store cleanly",
  );
}

/**
 * Owns a single official NATS process and a newly created JetStream directory.
 * The caller closes its publishers and consumers before stopping this process;
 * unexpected exit, oversized diagnostics or forced termination cannot qualify.
 */
export async function startNativeNatsProcess(
  configuration: Readonly<Record<string, unknown>>,
  signal: AbortSignal,
): Promise<NativeNatsProcess> {
  signal.throwIfAborted();
  const directory = await mkdtemp(
    join(tmpdir(), "reviewrouter-r5-nats-native-"),
  );
  let acquired = false;
  try {
    const binary = await prepare(directory, signal);
    const path = join(directory, "nats.conf");
    await writeFile(
      path,
      JSON.stringify({
        ...configuration,
        listen: "127.0.0.1:18222",
        jetstream: {
          store_dir: join(directory, "store"),
          max_mem_store: 1_048_576,
          max_file_store: 33_554_432,
        },
      }) + "\n",
      { mode: 0o600, flag: "wx" },
    );
    const child = spawn(binary, ["-c", path], {
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let closed = false;
    let outputBytes = 0;
    let invalid = false;
    const completion = new Promise<{
      code: number | null;
      signal: NodeJS.Signals | null;
    }>((resolve) => {
      child.once("error", () => {
        invalid = true;
      });
      child.once("close", (code, exitSignal) => {
        closed = true;
        resolve({ code, signal: exitSignal });
      });
    });
    const observe = (chunk: unknown): void => {
      if (
        !Buffer.isBuffer(chunk) ||
        (outputBytes += chunk.length) > 1_048_576
      ) {
        invalid = true;
      }
    };
    child.stdout.on("data", observe);
    child.stderr.on("data", observe);
    const pid = child.pid;
    if (pid === undefined) {
      await completion;
      throw new Error("Native NATS process was not acquired");
    }
    acquired = true;
    let stopping: Promise<void> | undefined;
    const stop = (): Promise<void> =>
      (stopping ??= (async () => {
        try {
          await terminate(child, pid, () => closed, completion);
          assert.ok(!invalid, "Native NATS output remained bounded");
        } finally {
          if (closed && !signalGroup(pid, 0)) {
            await rm(directory, { recursive: true });
          }
        }
      })());
    return {
      address: "nats://127.0.0.1:18222",
      assertRunning: () => {
        assert.ok(
          !invalid &&
            !closed &&
            child.exitCode === null &&
            child.signalCode === null,
        );
      },
      stop,
    };
  } finally {
    if (!acquired) {
      await rm(directory, { recursive: true });
    }
  }
}
