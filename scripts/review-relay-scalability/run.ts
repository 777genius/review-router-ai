import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { renameSync, rmSync, writeFileSync } from "node:fs";
import {
  mkdir,
  readdir,
  readlink,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { getHeapStatistics } from "node:v8";

type Failure = { name: string; message: string };
type CaseResult = {
  name: string;
  reviews: number;
  timeoutMs: number;
  status: "pending" | "running" | "passed" | "failed";
  startedAt?: string;
  endedAt?: string;
  error?: Failure;
};
const output = path.resolve(
  process.argv[2] ?? "tmp/review-relay-scalability/runner-results.json",
);
const rawRoot = path.resolve("tmp/review-relay-scalability");
const caseReportName = /^(short|parallel|slow)-(\d+|steady|overload)\.json$/;
async function reportDestination(file: string, depth = 0): Promise<string> {
  if (depth > 32) throw new Error("relay_load_status_path_unavailable");
  try {
    return await realpath(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  // Resolve a dangling report link, or its nearest existing parent, before
  // setup can fail and write a status receipt through that alias.
  const link = await readlink(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT" && error.code !== "EINVAL") throw error;
    return null;
  });
  if (link !== null)
    return reportDestination(
      path.isAbsolute(link) ? link : `${path.dirname(file)}${path.sep}${link}`,
      depth + 1,
    );
  return path.join(
    await reportDestination(path.dirname(file), depth + 1),
    path.basename(file),
  );
}
async function reportTarget(file: string) {
  const [destination, identity] = await Promise.all([
    reportDestination(file),
    stat(file, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    }),
  ]);
  return { destination, identity };
}
function sameReport(
  left: Awaited<ReturnType<typeof reportTarget>>,
  right: Awaited<ReturnType<typeof reportTarget>>,
) {
  return (
    left.destination === right.destination ||
    (left.identity !== null &&
      right.identity !== null &&
      left.identity.dev === right.identity.dev &&
      left.identity.ino === right.identity.ino)
  );
}

function temporaryReceiptPath(file: string) {
  return path.join(
    path.dirname(file),
    `.${path.basename(file)}.${process.pid}.${randomUUID()}.tmp`,
  );
}

async function writeReceipt(file: string, contents: string) {
  const temporary = temporaryReceiptPath(file);
  try {
    await writeFile(temporary, contents, { flag: "wx" });
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

function writeReceiptSync(file: string, contents: string) {
  const temporary = temporaryReceiptPath(file);
  try {
    writeFileSync(temporary, contents, { flag: "wx" });
    renameSync(temporary, file);
  } catch (error) {
    try {
      rmSync(temporary, { force: true });
    } catch {
      // Preserve the original write or rename failure.
    }
    throw error;
  }
}
let receiptPath = output;
try {
  const target = await reportTarget(output);
  // Preserve symlink output semantics while still writing by atomic rename.
  receiptPath = target.destination;
  const rawDestination = await reportDestination(rawRoot);
  const rawCases = (
    await readdir(rawRoot).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return [];
    })
  ).filter((file) => caseReportName.test(file));
  let conflicts =
    (path.dirname(output) === rawRoot &&
      caseReportName.test(path.basename(output))) ||
    (path.dirname(target.destination) === rawDestination &&
      caseReportName.test(path.basename(target.destination)));
  for (const file of rawCases)
    conflicts ||= sameReport(
      target,
      await reportTarget(path.join(rawRoot, file)),
    );
  if (conflicts) {
    console.error("relay_load_status_conflicts_with_case_report");
    process.exit(1);
  }
  const batchBaseline = process.env.REVIEW_ROUTER_RELAY_BASELINE_REPORT;
  const singleBaseline = process.env.REVIEW_ROUTER_RELAY_SINGLE_REPORT;
  const inputs =
    batchBaseline === undefined
      ? singleBaseline === undefined
        ? []
        : [singleBaseline]
      : [
          batchBaseline,
          singleBaseline ??
            path.join(path.dirname(batchBaseline), "short-1.json"),
        ];
  // Preserve configured inputs even when setup fails before they can be read.
  for (const file of inputs) {
    // Filesystem resolution must follow symlinks before any following `..`.
    if (sameReport(target, await reportTarget(file))) {
      console.error("relay_load_status_conflicts_with_baseline_report");
      process.exit(1);
    }
  }
} catch {
  console.error("relay_load_status_path_unavailable");
  process.exit(1);
}
const cases: CaseResult[] = [];
const startedAt = new Date().toISOString();
let sourceAfterSha: string | null = null;
let setupError: Failure | undefined;
function sourceSha() {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 10_000,
    }).trim();
  } catch {
    return null;
  }
}
const sourceBeforeSha = sourceSha();
function failure(error: unknown): Failure {
  const name = error instanceof Error ? error.name : "Error";
  const message = error instanceof Error ? error.message : "";
  // SQL/transport exceptions can contain credentials or bodies. The raw load
  // report already contains bounded outcome diagnostics, so keep CLI errors finite.
  return {
    name: [
      "Error",
      "AssertionError",
      "TypeError",
      "RangeError",
      "AbortError",
    ].includes(name)
      ? name
      : "Error",
    message: /^relay_load_[a-z0-9_]{1,120}$/.test(message)
      ? message
      : name === "AssertionError"
        ? "relay_load_assertion_failed"
        : "relay_load_case_failed",
  };
}
function report(endedAt: string | null) {
  const numPassedTests = cases.filter((row) => row.status === "passed").length;
  const numFailedTests = cases.filter((row) => row.status === "failed").length;
  const numPendingTests = cases.length - numPassedTests - numFailedTests;
  return (
    JSON.stringify(
      {
        schemaVersion: "reviewrouter.relay-scalability-runner.v1",
        framework: "node-direct",
        nodeVersion: process.version,
        harnessHeapSizeLimitBytes: getHeapStatistics().heap_size_limit,
        sourceBeforeSha,
        sourceAfterSha,
        startedAt,
        endedAt,
        numTotalTests: cases.length,
        numPassedTests,
        numFailedTests,
        numPendingTests,
        numTodoTests: 0,
        success:
          endedAt !== null &&
          !setupError &&
          cases.length > 0 &&
          numFailedTests === 0 &&
          numPendingTests === 0,
        ...(setupError ? { setupError } : {}),
        cases,
      },
      null,
      2,
    ) + "\n"
  );
}
await mkdir(path.dirname(receiptPath), { recursive: true });
try {
  if (process.argv.length > 3)
    throw new Error("relay_load_cli_accepts_one_output_path");
  process.env.REVIEW_ROUTER_RELAY_SCALABILITY_E2E ??= "1";
  const { relayLoadCases, relayLoadEnabled, runScalabilityCase } =
    await import("./runner.ts");
  if (!relayLoadEnabled)
    throw new Error("relay_load_cli_requires_enabled_fixture");
  cases.push(
    ...relayLoadCases.map((selected) => ({
      ...selected,
      status: "pending" as const,
    })),
  );
  await writeReceipt(receiptPath, report(null));
  for (const selected of cases) {
    selected.status = "running";
    selected.startedAt = new Date().toISOString();
    await writeReceipt(receiptPath, report(null));
    const retryDeadlineAtMs = performance.now() + selected.timeoutMs;
    const deadline = setTimeout(() => {
      selected.status = "failed";
      selected.endedAt = new Date().toISOString();
      selected.error = { name: "Error", message: "relay_load_case_timeout" };
      // Hard termination cannot qualify a partial cohort or prove cleanup.
      // Save the failure before exiting; normal runs keep the per-Action timeout.
      writeReceiptSync(receiptPath, report(selected.endedAt));
      process.exit(124);
    }, selected.timeoutMs);
    deadline.unref();
    try {
      await runScalabilityCase(
        selected.reviews,
        "node-direct",
        retryDeadlineAtMs,
      );
      selected.status = "passed";
    } catch (error) {
      selected.status = "failed";
      selected.error = failure(error);
    } finally {
      clearTimeout(deadline);
      selected.endedAt = new Date().toISOString();
      await writeReceipt(receiptPath, report(null));
    }
    console.log(
      JSON.stringify({
        name: selected.name,
        status: selected.status,
        ...(selected.error ? { error: selected.error } : {}),
      }),
    );
  }
} catch (error) {
  setupError = failure(error);
} finally {
  sourceAfterSha = sourceSha();
  const result = report(new Date().toISOString());
  await writeReceipt(receiptPath, result);
  if (
    setupError ||
    cases.length === 0 ||
    cases.some((row) => row.status !== "passed")
  )
    process.exitCode = 1;
}
