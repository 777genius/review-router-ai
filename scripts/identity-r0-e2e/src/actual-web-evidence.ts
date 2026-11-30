import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  copyFile,
  lstat,
  mkdir,
  readFile,
  readdir,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";

const ownedFiles = [
  "actual-web-native.ts",
  "actual-web-source.ts",
  "actual-web-context.ts",
  "actual-web-protocol.ts",
  "actual-web-database.ts",
  "actual-web-consent.ts",
  "actual-web-faults.ts",
  "actual-web-browser.ts",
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
  "gitlab-bootstrap.ts",
  "gitlab-browser-context.ts",
  "gitlab-callback.ts",
  "gitlab-consent.ts",
  "gitlab-fixture.ts",
  "gitlab-http.ts",
  "gitlab-native.ts",
  "gitlab-process.ts",
  "gitlab-product-browser.ts",
  "gitlab-product-postgres.ts",
  "gitlab-product-state.ts",
  "gitlab-profile.ts",
  "gitlab-provider-protocol.ts",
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

interface FailureDetail {
  readonly errorClass: string;
  readonly code?: string;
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
  ["actual_web_environment_failed", "environment-and-cleanup-failed"],
  ["actual_web_environment_cleanup_failed", "environment-cleanup-failed"],
  [
    "gitlab_fixture_bootstrap_and_cleanup_failed",
    "gitlab-bootstrap-and-cleanup-failed",
  ],
  ["gitlab_fixture_bootstrap_api_status", "gitlab-bootstrap-api-status"],
  ["gitlab_fixture_bootstrap_failed", "gitlab-bootstrap-failed"],
  ["gitlab_fixture_bootstrap_once", "gitlab-bootstrap-once"],
  ["gitlab_fixture_bootstrap_result", "gitlab-bootstrap-result"],
  [
    "gitlab_fixture_bootstrap_revocation_failed",
    "gitlab-bootstrap-revocation-failed",
  ],
  ["gitlab_fixture_bootstrap_revoke", "gitlab-bootstrap-revoke"],
  [
    "gitlab_fixture_bootstrap_still_authorized",
    "gitlab-bootstrap-still-authorized",
  ],
  ["gitlab_fixture_browser_cleanup_failed", "gitlab-browser-cleanup-failed"],
  ["gitlab_fixture_browser_runtime_error", "gitlab-browser-runtime-error"],
  [
    "gitlab_fixture_browser_setup_cleanup_failed",
    "gitlab-browser-setup-cleanup-failed",
  ],
  ["gitlab_fixture_callback_refused", "gitlab-callback-refused"],
  [
    "gitlab_fixture_callback_start_cleanup_failed",
    "gitlab-callback-start-cleanup-failed",
  ],
  ["gitlab_fixture_callback_start_failed", "gitlab-callback-start-failed"],
  ["gitlab_fixture_cleanup_failed", "gitlab-cleanup-failed"],
  ["gitlab_fixture_consent_was_skipped", "gitlab-consent-was-skipped"],
  ["gitlab_fixture_container_missing", "gitlab-container-missing"],
  ["gitlab_fixture_container_oom", "gitlab-container-oom"],
  ["gitlab_fixture_container_owner", "gitlab-container-owner"],
  ["gitlab_fixture_container_stopped", "gitlab-container-stopped"],
  ["gitlab_fixture_credential_required", "gitlab-credential-required"],
  ["gitlab_fixture_endpoint_refused", "gitlab-endpoint-refused"],
  [
    "gitlab_fixture_external_browser_request",
    "gitlab-external-browser-request",
  ],
  ["gitlab_fixture_free_storage", "gitlab-free-storage"],
  ["gitlab_fixture_host_cpu", "gitlab-host-cpu"],
  ["gitlab_fixture_host_memory", "gitlab-host-memory"],
  ["gitlab_fixture_image_digest", "gitlab-image-digest"],
  ["gitlab_fixture_inspection_shape", "gitlab-inspection-shape"],
  ["gitlab_fixture_json_object_required", "gitlab-json-object-required"],
  ["gitlab_fixture_local_docker_storage", "gitlab-local-docker-storage"],
  ["gitlab_fixture_local_path_required", "gitlab-local-path-required"],
  ["gitlab_fixture_local_request_failed", "gitlab-local-request-failed"],
  ["gitlab_fixture_localhost_dns", "gitlab-localhost-dns"],
  [
    "gitlab_fixture_native_oauth_cleanup_failed",
    "gitlab-native-oauth-cleanup-failed",
  ],
  [
    "gitlab_fixture_no_runner_or_external_pipeline_execution",
    "gitlab-no-runner-or-external-pipeline-execution",
  ],
  [
    "gitlab_fixture_original_session_deadline",
    "gitlab-original-session-deadline",
  ],
  ["gitlab_fixture_original_token_deadline", "gitlab-original-token-deadline"],
  ["gitlab_fixture_png_size", "gitlab-png-size"],
  ["gitlab_fixture_positive_id_required", "gitlab-positive-id-required"],
  ["gitlab_fixture_product_cleanup_failed", "gitlab-product-cleanup-failed"],
  ["gitlab_fixture_product_response_limit", "gitlab-product-response-limit"],
  ["gitlab_fixture_readiness_timeout", "gitlab-readiness-timeout"],
  ["gitlab_fixture_readiness_probe_shape", "gitlab-readiness-probe-shape"],
  ...["local", "host"].flatMap((endpoint) =>
    [
      "unobserved",
      "ready",
      "transport",
      "body",
      "403",
      "404",
      "502",
      "503",
      "http",
    ].map((state): [string, string] => [
      "gitlab_fixture_readiness_" + endpoint + "_" + state,
      "gitlab-readiness-" + endpoint + "-" + state,
    ]),
  ),
  ["gitlab_fixture_services_stop_failed", "gitlab-services-stop-failed"],
  ["gitlab_fixture_shutdown_sigkill", "gitlab-shutdown-sigkill"],
  [
    "gitlab_fixture_requires_localhost_isolation_fix",
    "gitlab-requires-localhost-isolation-fix",
  ],
  ["gitlab_fixture_response_invalid", "gitlab-response-invalid"],
  ["gitlab_fixture_response_limit", "gitlab-response-limit"],
  [
    "gitlab_fixture_start_and_cleanup_failed",
    "gitlab-start-and-cleanup-failed",
  ],
  ["gitlab_fixture_start_failed", "gitlab-start-failed"],
  ["gitlab_fixture_unclean_shutdown", "gitlab-unclean-shutdown"],
  ["gitlab_fixture_cleanup_incomplete", "gitlab-cleanup-incomplete"],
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

/** Fixed codes and owned source locations only; never messages, pipes or URLs. */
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
  "gitlab-native-consent.png",
  "gitlab-inventory-connected.png",
  "gitlab-setup-resumed.png",
  "gitlab-installation-complete.png",
  "gitlab-declined-still-signed-in.png",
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
