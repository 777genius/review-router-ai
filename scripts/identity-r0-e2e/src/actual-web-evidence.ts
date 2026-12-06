import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  readFile,
  readdir,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import {
  ownedProcessStopFacts,
  type OwnedProcessStopFacts,
} from "./process.ts";

const ownedFiles = [
  "actual-web-native.ts",
  "actual-web-source.ts",
  "actual-web-context.ts",
  "actual-web-social-browser.ts",
  "actual-web-social-fixture.ts",
  "actual-web-protocol.ts",
  "actual-web-database.ts",
  "actual-web-consent.ts",
  "actual-web-faults.ts",
  "actual-web-browser.ts",
  "actual-web-adoption-browser.ts",
  "actual-web-prerequisites.ts",
  "actual-web-environment.ts",
  "actual-web-custody.ts",
  "actual-web-evidence.ts",
  "lifecycle-fixture.ts",
  "lifecycle-exercise.ts",
  "lifecycle-nats.ts",
  "lifecycle-authority.ts",
  "lifecycle-delivery.ts",
  "process.ts",
  "joint-browser.ts",
  "joint-native.ts",
  "joint-state.ts",
  "joint-consumer-fixture.ts",
  "joint-ci.ts",
] as const;

export const actualWebEnvironmentStages = [
  "database-preflight",
  "consumer-migrations",
  "authority-migrations",
  "realm-materialization",
  "keycloak-build",
  "keycloak-start",
  "keycloak-readiness",
  "identity-start",
  "identity-readiness",
] as const;

const serverNetworkTargets = [
  "next-version-probe",
  "npm-registry",
  "next-telemetry",
  "github-web",
  "github-api",
  "github-raw",
  "reviewrouter-public",
  "mux",
  "loopback-authority",
  "unix-socket",
  "other-external",
] as const;
const serverNetworkOwners = [
  "next",
  "openid-client",
  "octokit",
  "prisma",
  "connect",
  "web-bundle",
  "other",
] as const;
type ServerNetworkTarget = (typeof serverNetworkTargets)[number];
type ServerNetworkOwner = (typeof serverNetworkOwners)[number];
type ServerNetworkRecord = {
  readonly kind: "next-development-probe" | "external-request";
  readonly transport: "fetch" | "http";
  readonly target: ServerNetworkTarget;
  readonly owner: ServerNetworkOwner;
};

/** Fixed public categories only. Never return a hostname, URL, or stack. */
export function classifyServerNetworkTarget(
  hostname: unknown,
  developmentProbe = false,
): ServerNetworkTarget {
  if (developmentProbe) return "next-version-probe";
  if (typeof hostname !== "string") return "other-external";
  switch (hostname.toLowerCase()) {
    case "registry.npmjs.org":
      return "npm-registry";
    case "telemetry.nextjs.org":
      return "next-telemetry";
    case "github.com":
      return "github-web";
    case "api.github.com":
      return "github-api";
    case "raw.githubusercontent.com":
      return "github-raw";
    case "reviewrouter.org":
    case "www.reviewrouter.org":
    case "api.reviewrouter.org":
      return "reviewrouter-public";
    case "image.mux.com":
    case "stream.mux.com":
      return "mux";
    default: {
      const loopbackAuthority =
        /^(?:localhost|127\.0\.0\.1|\[::1\]):[0-9]{1,5}$/u;
      if (loopbackAuthority.test(hostname)) return "loopback-authority";
      return "other-external";
    }
  }
}

export function classifyServerNetworkOwner(
  stack: string | undefined,
): ServerNetworkOwner {
  const boundedStack = (stack ?? "").slice(0, 16_384);
  const frames = boundedStack.split("\n").slice(1, 33);
  for (const line of frames) {
    if (/\/node_modules\/openid-client\//u.test(line)) return "openid-client";
    if (/\/node_modules\/@octokit\//u.test(line)) return "octokit";
    if (/\/node_modules\/@prisma\//u.test(line)) return "prisma";
    if (/\/node_modules\/@connectrpc\//u.test(line)) return "connect";
    if (/\/node_modules\/next\//u.test(line)) return "next";
    if (/\/\.next\/server\//u.test(line)) return "web-bundle";
  }
  return "other";
}

function isServerNetworkRecord(value: unknown): value is ServerNetworkRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const row = value as Record<string, unknown>;
  if (Object.keys(row).sort().join(",") !== "kind,owner,target,transport")
    return false;
  const probe = row.kind === "next-development-probe";
  if (!probe && row.kind !== "external-request") return false;
  if (row.transport !== "fetch" && row.transport !== "http") return false;
  if (!serverNetworkTargets.some((target) => row.target === target))
    return false;
  if (!serverNetworkOwners.some((owner) => row.owner === owner)) return false;
  return probe === (row.target === "next-version-probe");
}

/** The private append-only log is projected into a bounded closed diagnostic. */
export function parseServerNetworkEvidence(raw: string): {
  readonly attempts: number;
  readonly first: ServerNetworkRecord | null;
} {
  try {
    assert.ok(Buffer.byteLength(raw) <= 65_536);
    if (raw === "") return { attempts: 0, first: null };
    assert.ok(raw.endsWith("\n"));
    const lines = raw.slice(0, -1).split("\n");
    assert.ok(lines.length <= 1_024);
    let first: ServerNetworkRecord | null = null;
    for (const line of lines) {
      const row: unknown = JSON.parse(line);
      assert.ok(isServerNetworkRecord(row));
      assert.equal(JSON.stringify(row), line);
      first ??= row;
    }
    return { attempts: lines.length, first };
  } catch {
    throw new Error("actual_web_server_network_log_invalid");
  }
}

export function readServerNetworkEvidence(path: string) {
  try {
    const metadata = lstatSync(path);
    const regularFile = metadata.isFile() && !metadata.isSymbolicLink();
    assert.ok(regularFile && metadata.size <= 65_536);
    return parseServerNetworkEvidence(readFileSync(path, "utf8"));
  } catch {
    throw new Error("actual_web_server_network_log_invalid");
  }
}

export function assertServerNetworkQuiet(path: string): void {
  if (readServerNetworkEvidence(path).attempts !== 0)
    throw new Error("actual_web_server_network_violation");
}

interface FailureDetail {
  readonly errorClass: string;
  readonly code?: string;
  readonly processStop?: OwnedProcessStopFacts;
  readonly frames?: readonly { file: string; line: number; column: number }[];
  readonly causes?: readonly FailureDetail[];
  readonly causesTruncated?: true;
}

const failureCodes = new Map<string, string>([
  ...actualWebEnvironmentStages.map((stage): [string, string] => [
    "actual_web_environment_" + stage,
    "environment-" + stage,
  ]),
  ["R0 native prerequisite command failed", "native-command-failed"],
  ["R0 process exited before readiness", "process-exited-before-readiness"],
  ["R0 native process did not become ready", "process-readiness-deadline"],
  ["R0 owned process group did not terminate", "process-group-remained"],
  [
    "R0 child required forced termination; cleanup was incomplete",
    "process-forced-termination",
  ],
  ["R0 child reported unsuccessful shutdown", "process-shutdown-failed"],
  ["actual_web_database_clients_remain", "database-clients-remained"],
  ["actual_web_server_network_violation", "server-network-violation"],
  ["actual_web_server_network_log_invalid", "server-network-log-invalid"],
  ["actual_web_environment_failed", "environment-and-cleanup-failed"],
  ["actual_web_environment_cleanup_failed", "environment-cleanup-failed"],
]);

function failureFrames(error: Error) {
  const frames: { file: string; line: number; column: number }[] = [];
  for (const line of (error.stack ?? "")
    .slice(0, 16_384)
    .split("\n")
    .slice(1, 33)) {
    const match =
      /\/scripts\/identity-r0-e2e\/src\/([a-z-]+\.ts):([0-9]{1,7}):([0-9]{1,7})\)?$/u.exec(
        line,
      );
    if (
      !match?.[1] ||
      !match[2] ||
      !match[3] ||
      !ownedFiles.some((name) => name === match[1])
    )
      continue;
    const record = {
      file: match[1],
      line: Number(match[2]),
      column: Number(match[3]),
    };
    if (
      record.line < 1 ||
      record.column < 1 ||
      frames.some(
        (value) =>
          value.file === record.file &&
          value.line === record.line &&
          value.column === record.column,
      )
    )
      continue;
    frames.push(record);
    if (frames.length === 4) break;
  }
  return frames;
}

/** Fixed codes, owned locations and stop facts; never messages, pipes or URLs. */
export function actualWebFailure(stage: string, error: unknown) {
  assert.match(stage, /^[a-zA-Z0-9-]{1,80}$/u);
  const seen = new Set<Error>();
  const describe = (value: unknown, depth: number): FailureDetail => {
    if (!(value instanceof Error)) return { errorClass: "Error" };
    if (seen.has(value) || seen.size >= 8)
      return { errorClass: "Error", causesTruncated: true };
    seen.add(value);
    const errorClass = [
      "Error",
      "TypeError",
      "RangeError",
      "AssertionError",
      "TimeoutError",
      "AggregateError",
    ].includes(value.name)
      ? value.name
      : "Error";
    const code = failureCodes.get(value.message);
    const processStop = ownedProcessStopFacts(value);
    const frames = failureFrames(value);
    const candidates: unknown[] = [];
    if (value.cause !== undefined) candidates.push(value.cause);
    if (value instanceof AggregateError)
      candidates.push(...value.errors.slice(0, 4));
    const causes =
      depth < 3
        ? candidates.slice(0, 4).map((cause) => describe(cause, depth + 1))
        : [];
    const truncated =
      candidates.length > 4 ||
      (value instanceof AggregateError && value.errors.length > 4) ||
      (depth >= 3 && candidates.length > 0);
    return {
      errorClass,
      ...(code === undefined ? {} : { code }),
      ...(processStop === undefined ? {} : { processStop }),
      ...(frames.length ? { frames } : {}),
      ...(causes.length ? { causes } : {}),
      ...(truncated ? { causesTruncated: true as const } : {}),
    };
  };
  return { stage, ...describe(error, 0) };
}

const nativeNames = ["missing", "connected", "signout-error"].flatMap((state) =>
  [390, 900, 1440].flatMap((width) =>
    ["light", "dark"].map(
      (theme) => "screens/" + state + "-" + width + "-" + theme + ".png",
    ),
  ),
);
const centralNames = [
  "central-connections.png",
  "central-dashboard.png",
  "central-home.png",
  "restart-denied.png",
  "social-signin-390-light.png",
  "social-signin-390-dark.png",
  "social-signin-1440-light.png",
  "social-signin-1440-dark.png",
  "adoption-native-proof.png",
  "adoption-connected.png",
].map((name) => "screens/" + name);
const nativeJson = [
  "manifest.json",
  "browser-progress.json",
  "source-before.json",
  "source-after.json",
  "next-env.d.ts",
];

async function copyExisting(source: string, target: string): Promise<void> {
  try {
    const metadata = await lstat(source);
    assert.ok(
      metadata.isFile() &&
        !metadata.isSymbolicLink() &&
        metadata.size <= 8_388_608,
    );
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return;
    throw error;
  }
  await copyFile(source, target);
}

/** Only fixed public reports and actual PNGs are copied; private process logs stay private. */
export async function sealActualWebArtifact(
  output: string,
  report: unknown,
): Promise<void> {
  const directory = join(output, "public");
  await mkdir(join(directory, "native/screens"), {
    recursive: true,
    mode: 0o700,
  });
  const baseline = join(output, "private/rr-r4-ui-native-baseline");
  for (const name of [...nativeJson, ...nativeNames])
    await copyExisting(join(baseline, name), join(directory, "native", name));
  for (const name of ["source-inputs.json", "source-after.json"])
    await copyExisting(join(output, name), join(directory, name));
  await writeFile(
    join(directory, "native-result.json"),
    JSON.stringify(report, null, 2) + "\n",
    { flag: "wx", mode: 0o600 },
  );
  const allowed = new Set([
    "source-inputs.json",
    "source-after.json",
    "native-result.json",
    ...centralNames,
    ...nativeJson.map((name) => "native/" + name),
    ...nativeNames.map((name) => "native/" + name),
  ]);
  const files: { path: string; bytes: number; sha256: string }[] = [];
  const visit = async (relative: string): Promise<void> => {
    for (const name of await readdir(join(directory, relative))) {
      const path = relative ? relative + "/" + name : name;
      const metadata = await lstat(join(directory, path));
      assert.ok(!metadata.isSymbolicLink());
      if (metadata.isDirectory()) {
        assert.ok(["screens", "native", "native/screens"].includes(path));
        await visit(path);
      } else {
        assert.ok(
          metadata.isFile() && allowed.has(path) && metadata.size <= 8_388_608,
        );
        const bytes = await readFile(join(directory, path));
        if (path.endsWith(".png")) {
          assert.ok(bytes.length > 24);
          assert.equal(
            bytes.subarray(0, 8).toString("hex"),
            "89504e470d0a1a0a",
          );
        }
        files.push({
          path,
          bytes: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        });
      }
    }
  };
  await visit("");
  assert.ok(files.length > 0 && files.length <= allowed.size);
  files.sort((a, b) => a.path.localeCompare(b.path));
  await writeFile(
    join(directory, "manifest.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        kind: "actual-Web-and-worker-closed-output",
        files,
      },
      null,
      2,
    ) + "\n",
    { flag: "wx", mode: 0o600 },
  );
}
