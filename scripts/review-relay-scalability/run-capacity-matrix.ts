import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, openSync } from "node:fs";
import {
  appendFile,
  mkdir,
  readFile,
  rename,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";

type ProcessResult = { exitCode: number | null; signal: NodeJS.Signals | null };
type ReportSummary = { file: string } & (
  | { unavailable: true }
  | {
      unavailable?: false;
      // Preserve partial observations; only validated fields qualify a phase.
      offered: unknown;
      completed: unknown;
      outcomeCounts: unknown;
      qualification: unknown;
    }
);
type Phase = {
  name: string;
  profile: string;
  steps: number[];
  status: "pending" | "running" | "passed" | "failed" | "blocked";
  reports: ReportSummary[];
  startedAt?: string;
  endedAt?: string;
  exitCode?: number | null;
  signal?: NodeJS.Signals | null;
  reason?: "matching_strict_baseline_failed" | "prior_phase_interrupted";
  interrupted?: true;
};
type CompletedReceipt = {
  schemaVersion: "reviewrouter.relay-scalability-runner.v1";
  framework: "node-direct";
  nodeVersion: "v24.21.0";
  sourceBeforeSha: string;
  sourceAfterSha: string;
  success: boolean;
  endedAt: string;
  numTotalTests: number;
  numPassedTests: number;
  numFailedTests: number;
  numPendingTests: 0;
  numTodoTests: 0;
  cases: { reviews: number; status: "passed" | "failed"; endedAt: string }[];
};
type MatrixSummary = {
  schemaVersion: "reviewrouter.relay-capacity-matrix.v1";
  sourceSha: string;
  actionSha: string;
  startedAt: string;
  endedAt: string | null;
  success: boolean;
  host: {
    platform: NodeJS.Platform;
    architecture: string;
    kernel: string;
    logicalCpus: number;
    cpuModel: string | null;
    totalMemoryBytes: number;
    nodeVersion: string;
    runnerImage: string | null;
    runnerImageVersion: string | null;
  };
  phases: Phase[];
  actionBundleSha256?: string;
  sourceUnchanged?: boolean;
  setupOrCollectionError?: "relay_capacity_run_failed";
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// A fixed, opt-in CI qualification. Keep scheduling and assertions in runner.ts.
const actionSha = "a24b2a25d36334a66e6d0a3db6e8cb5a4ff2eef3";
const rawRoot = path.resolve("tmp/review-relay-scalability");
const outputRoot = path.join(rawRoot, "capacity-matrix");
const logRoot = path.join(rawRoot, "capacity-logs");
const priorRoot = path.join(rawRoot, `prior-capacity-${Date.now()}`);
const git = (args: string[]): string =>
  execFileSync("git", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 10_000,
  }).trim();
const sourceSha = git(["rev-parse", "HEAD"]);
const sourceDirty = () =>
  git(["status", "--porcelain", "--untracked-files=normal"]) !== "";
const phases = [
  { name: "ordinary-burst", profile: "short", steps: [1, 6, 16, 32, 64] },
  { name: "parallel-burst", profile: "parallel", steps: [1, 6, 16, 32, 64] },
  { name: "slow-burst", profile: "slow", steps: [1, 6, 16, 32, 64] },
  { name: "baseline", profile: "short", steps: [1, 64] },
  { name: "steady", profile: "short", steps: [0] },
  { name: "overload", profile: "short", steps: [0] },
].map<Phase>((phase) => ({ ...phase, status: "pending", reports: [] }));
const summary: MatrixSummary = {
  schemaVersion: "reviewrouter.relay-capacity-matrix.v1",
  sourceSha,
  actionSha,
  startedAt: new Date().toISOString(),
  endedAt: null,
  success: false,
  host: {
    platform: process.platform,
    architecture: process.arch,
    kernel: os.release(),
    logicalCpus: os.cpus().length,
    cpuModel: os.cpus()[0]?.model ?? null,
    totalMemoryBytes: os.totalmem(),
    nodeVersion: process.version,
    runnerImage: process.env.ImageOS ?? null,
    runnerImageVersion: process.env.ImageVersion ?? null,
  },
  phases,
};
await mkdir(rawRoot, { recursive: true });
// Refuse to overwrite any previous invocation's evidence.
await mkdir(outputRoot);
await mkdir(logRoot, { recursive: true });
const save = () =>
  writeFile(
    path.join(outputRoot, "matrix-results.json"),
    `${JSON.stringify(summary, null, 2)}\n`,
  );
const json = async (file: string): Promise<unknown> =>
  JSON.parse(await readFile(file, "utf8"));
async function note(text: string): Promise<void> {
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY)
    await appendFile(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
}
function completedReceipt(
  receipt: unknown,
  phase: Phase,
): receipt is CompletedReceipt {
  if (!isRecord(receipt) || !Array.isArray(receipt.cases)) return false;
  const cases: unknown[] = receipt.cases;
  const passed = cases.filter(
    (row) => isRecord(row) && row.status === "passed",
  ).length;
  const failed = cases.filter(
    (row) => isRecord(row) && row.status === "failed",
  ).length;
  return (
    receipt.schemaVersion === "reviewrouter.relay-scalability-runner.v1" &&
    receipt.framework === "node-direct" &&
    receipt.nodeVersion === "v24.21.0" &&
    receipt.sourceBeforeSha === sourceSha &&
    receipt.sourceAfterSha === sourceSha &&
    receipt.success === (failed === 0) &&
    typeof receipt.endedAt === "string" &&
    Number.isFinite(Date.parse(receipt.endedAt)) &&
    !receipt.setupError &&
    receipt.numTotalTests === phase.steps.length &&
    receipt.numPassedTests === passed &&
    receipt.numFailedTests === failed &&
    passed + failed === phase.steps.length &&
    receipt.numPendingTests === 0 &&
    receipt.numTodoTests === 0 &&
    cases.length === phase.steps.length &&
    cases.every(
      (row, i) =>
        isRecord(row) &&
        typeof row.reviews === "number" &&
        row.reviews === phase.steps[i] &&
        (row.status === "passed" || row.status === "failed") &&
        typeof row.endedAt === "string" &&
        Number.isFinite(Date.parse(row.endedAt)),
    )
  );
}
await save();
try {
  const actionDir = process.env.REVIEW_ROUTER_ACTION_SOURCE_DIR;
  if (
    process.version !== "v24.21.0" ||
    !actionDir ||
    sourceDirty() ||
    git(["-C", actionDir, "rev-parse", "HEAD"]) !== actionSha
  )
    throw new Error("relay_capacity_source_or_runtime_mismatch");
  summary.actionBundleSha256 = createHash("sha256")
    .update(await readFile(path.join(actionDir, "dist/index.js")))
    .digest("hex");
  await note(
    `## Relay capacity qualification\n\nSource: \`${sourceSha}\` · Action: \`${actionSha}\`\n\nNode ${process.version}; ${summary.host.logicalCpus} CPUs (${summary.host.cpuModel}); ${(summary.host.totalMemoryBytes / 2 ** 30).toFixed(2)} GiB RAM; ${process.platform}/${process.arch}.\n\nBurst accounting passes do not establish zero-loss capacity. Long phases use this job's matching strict baseline; steady measures a real hour.`,
  );
  for (const phase of phases) {
    const mode =
      phase.name === "steady" || phase.name === "overload"
        ? phase.name
        : "burst";
    const baseline = phase.name === "baseline";
    const accountingOnly = mode === "burst" && !baseline;
    if (
      mode !== "burst" &&
      phases.find((row) => row.name === "baseline")?.status !== "passed"
    ) {
      phase.status = "blocked";
      phase.reason = "matching_strict_baseline_failed";
      await save();
      await note(`- ${phase.name}: blocked (matching strict baseline failed)`);
      continue;
    }
    const phaseRoot = path.join(outputRoot, phase.name);
    const expected =
      mode !== "burst"
        ? [`short-${mode}.json`]
        : phase.steps.map((n) => `${phase.profile}-${n}.json`);
    await mkdir(phaseRoot);
    await mkdir(path.join(priorRoot, phase.name), { recursive: true });
    for (const file of expected) {
      const raw = path.join(rawRoot, file);
      try {
        await rename(raw, path.join(priorRoot, phase.name, file));
      } catch (error) {
        if (!isRecord(error) || error.code !== "ENOENT") throw error;
      }
      // Writes go directly into this invocation's artifact, including on cancellation.
      // Previous raw files stay outside the upload glob and cannot satisfy this run.
      await symlink(path.join(phaseRoot, file), raw);
    }
    phase.status = "running";
    phase.startedAt = new Date().toISOString();
    await save();
    const log = openSync(path.join(logRoot, `${phase.name}.log`), "wx");
    const result = await new Promise<ProcessResult>((resolve) => {
      const child = spawn(
        process.execPath,
        [
          "--max-old-space-size=512",
          "--import",
          "tsx",
          "scripts/review-relay-scalability/run.ts",
          path.join(phaseRoot, "runner-results.json"),
        ],
        {
          env: {
            ...process.env,
            NODE_OPTIONS: "--max-old-space-size=512",
            REVIEW_ROUTER_RELAY_SCALABILITY_E2E: "1",
            REVIEW_ROUTER_RELAY_LOAD_MODE: mode,
            REVIEW_ROUTER_RELAY_LOAD_PROFILE: phase.profile,
            REVIEW_ROUTER_RELAY_LOAD_STEPS:
              mode !== "burst" ? "1" : phase.steps.join(","),
            REVIEW_ROUTER_RELAY_BURST_ACCOUNTING_ONLY: accountingOnly
              ? "1"
              : "0",
            REVIEW_ROUTER_RELAY_TURN_DELAY_MS: "2000",
            REVIEW_ROUTER_RELAY_SLOW_STREAM_MS: "60000",
            REVIEW_ROUTER_RELAY_CLOSE_DELAY_MS: "0",
            // The previous 3 s candidate did not complete its strict cohort.
            // Calibrate one fixed lower offered rate; burst arrivals stay simultaneous.
            REVIEW_ROUTER_RELAY_ARRIVAL_INTERVAL_MS: baseline ? "6000" : "0",
            REVIEW_ROUTER_RELAY_BASELINE_REPORT: path.join(
              outputRoot,
              "baseline/short-64.json",
            ),
            REVIEW_ROUTER_RELAY_SINGLE_REPORT: path.join(
              outputRoot,
              "baseline/short-1.json",
            ),
          },
          stdio: ["ignore", log, log],
        },
      );
      child.once("error", () => resolve({ exitCode: null, signal: null }));
      child.once("close", (exitCode, signal) => resolve({ exitCode, signal }));
    });
    closeSync(log);
    Object.assign(phase, result, { endedAt: new Date().toISOString() });
    let reportsValid = true;
    for (const file of expected) {
      try {
        const report = await json(path.join(phaseRoot, file));
        if (!isRecord(report))
          throw new Error("relay_capacity_raw_report_invalid");
        const qualification = isRecord(report.qualification)
          ? report.qualification
          : undefined;
        phase.reports.push({
          file,
          offered: report.offered,
          completed: report.completed,
          outcomeCounts: report.outcomeCounts,
          qualification: report.qualification,
        });
        reportsValid &&=
          report.schemaVersion === "reviewrouter.relay-scalability-lab.v2" &&
          report.serverSha === sourceSha &&
          report.actionSha === actionSha &&
          report.sourceUnchanged === true &&
          report.sourceDirty === false &&
          report.profile === phase.profile &&
          report.mode === mode &&
          report.burstAccountingOnly === accountingOnly &&
          (!baseline || qualification?.resourceCostsAvailable === true) &&
          (mode !== "steady" ||
            qualification?.laboratorySustainedRateQualified === true) &&
          (mode !== "overload" ||
            qualification?.overloadDrainQualified === true);
      } catch {
        reportsValid = false;
        phase.reports.push({ file, unavailable: true });
      }
    }
    const receipt = await json(
      path.join(phaseRoot, "runner-results.json"),
    ).catch(() => null);
    const completed = completedReceipt(receipt, phase);
    phase.status =
      result.exitCode === 0 &&
      !result.signal &&
      completed &&
      receipt.success === true &&
      reportsValid
        ? "passed"
        : "failed";
    await save();
    await note(
      `- ${phase.name}: **${phase.status}**; ${phase.reports.filter((row) => !row.unavailable).length}/${expected.length} raw reports; exit ${result.exitCode ?? "unavailable"}${result.signal ? ` (${result.signal})` : ""}.`,
    );
    // Only terminal receipts prove every selected case returned through cleanup.
    // Abrupt exits, including code 1, may leave Actions alive: do not reset their DB.
    if (
      !completed ||
      result.signal ||
      result.exitCode === null ||
      result.exitCode === 124
    ) {
      phase.interrupted = true;
      for (const remaining of phases.filter(
        (row) => row.status === "pending",
      )) {
        remaining.status = "blocked";
        remaining.reason = "prior_phase_interrupted";
      }
      break;
    }
  }
  summary.sourceUnchanged =
    git(["rev-parse", "HEAD"]) === sourceSha && !sourceDirty();
  summary.success =
    summary.sourceUnchanged &&
    phases.every((phase) => phase.status === "passed");
} catch {
  // Do not export raw child logs, SQL exceptions, environment values or secrets.
  summary.setupOrCollectionError = "relay_capacity_run_failed";
} finally {
  summary.endedAt = new Date().toISOString();
  await save();
  if (!summary.success) process.exitCode = 1;
}
