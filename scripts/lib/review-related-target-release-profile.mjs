import { createHash } from "node:crypto";
import { posix as posixPath } from "node:path";
import { relatedTargetCodexContextExtensionV1 } from "../../packages/protocol-review-action-v2/src/generated/provider-invocation-manifest-v3.ts";
import { relatedTargetContextExtensionV1 } from "../../packages/protocol-review-action-v2/src/generated/provider-invocation-manifest-v2.ts";
import {
  gitText,
  listCommitDirectory,
  readCommitFile,
} from "./git-release-artifacts.mjs";
import {
  bindRelatedTargetReleaseProfile,
  PUBLIC_GENERATED_DIRECTORY,
} from "./review-action-v2-release-manifests.mjs";

const qualificationPath =
  "tools/ocr/qualifications/related-target-context-v1.manifest";
const codexQualificationPath =
  "tools/codex/qualifications/related-target-context-v1.manifest";
const codexQualificationSources = Object.freeze([
  "src/analysis/llm/prompt-builder.ts",
  "src/review-skills/review-skills.ts",
  "src/control-plane/generated/review-action-v2/review-skills-contract.ts",
  "__tests__/unit/review-skills/review-skills.test.ts",
  "src/providers/codex.ts",
  "src/providers/review-output.ts",
  "src/providers/prepared-invocation.ts",
  "src/types/index.ts",
  "src/review-orchestration/infrastructure/codex-review-invocation-adapter.ts",
  "src/review-orchestration/infrastructure/ocr-related-target-evidence.ts",
  "src/review-orchestration/infrastructure/production-t0-review-runner.ts",
  "src/review-orchestration/application/review-orchestration-ports.ts",
  "src/review-projection/domain/related-target-pairs.ts",
  "src/control-plane/review-agent-profiles.json",
  "src/codex-oauth/codex-cli.ts",
  "src/codex-oauth/account-gateway-reviewer-session.ts",
  "src/codex-oauth/gitlab-account-gateway-runtime.ts",
  "src/control-plane/approved-review-agent.ts",
  "__tests__/integration/codex-related-target-real-cli.test.ts",
  "__tests__/unit/providers/codex-related-target-output.test.ts",
  "__tests__/unit/review-orchestration/codex-related-target-adapter.test.ts",
  "__tests__/unit/review-projection/related-target-pairs.test.ts",
]);
const patchesPath = "tools/ocr/patches";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const digest = /^[a-f0-9]{64}$/;

/** Check semantic capability constants against committed, handoff-bound bytes.
 * This is necessary for V2 metadata but does not itself qualify a binary. */
export function verifyRelatedTargetGeneratedCapabilityDigests(input) {
  const kinds = input.agentKinds ?? ["ocr", "codex"];
  if (
    !Array.isArray(kinds) ||
    kinds.length < 1 ||
    kinds.some((kind) => kind !== "ocr" && kind !== "codex") ||
    new Set(kinds).size !== kinds.length
  )
    throw new Error("related_target_release_capability_digests_mismatch");
  if (
    kinds.includes("codex") &&
    (!input.relatedTargetCodexProfile ||
      input.relatedTargetCodexProfile.extensionId !==
        relatedTargetCodexContextExtensionV1.extensionId ||
      input.relatedTargetCodexProfile.canonicalizerDigest !==
        relatedTargetCodexContextExtensionV1.canonicalizerDigest)
  )
    throw new Error("related_target_release_codex_canonicalizer_mismatch");
  if (
    kinds.includes("ocr") &&
    (!input.relatedTargetProfile ||
      input.relatedTargetProfile.extensionId !==
        relatedTargetContextExtensionV1.extensionId ||
      input.relatedTargetProfile.canonicalizerDigest !==
        relatedTargetContextExtensionV1.canonicalizerDigest)
  )
    throw new Error("related_target_release_ocr_canonicalizer_mismatch");
  const names = ["review-related-target-capability-digests.ts"];
  if (kinds.includes("ocr"))
    names.push(
      "review-ocr-related-context-rule.ts",
      "provider-invocation-manifest-v2.ts",
    );
  if (kinds.includes("codex"))
    names.push(
      "review-codex-related-output-schema.ts",
      "provider-invocation-manifest-v3.ts",
    );
  const bytes = new Map();
  for (const name of names) {
    const path = posixPath.join(
      input.generatedDirectory ?? PUBLIC_GENERATED_DIRECTORY,
      name,
    );
    const record = gitText(input.actionRepo, [
      "ls-tree",
      input.actionCommitSha,
      "--",
      path,
    ]);
    if (
      !/^100644 blob [a-f0-9]{40}\t/.test(record) ||
      !record.endsWith(`\t${path}`)
    )
      throw new Error("related_target_release_capability_digests_mismatch");
    const data = readCommitFile(input.actionRepo, input.actionCommitSha, path);
    if (
      !digest.test(input.generatedFileDigests?.[name] ?? "") ||
      hash(data) !== input.generatedFileDigests[name]
    )
      throw new Error("related_target_release_capability_digests_mismatch");
    bytes.set(name, data);
  }
  const constants = bytes
    .get("review-related-target-capability-digests.ts")
    .toString("utf8");
  const match =
    /^\/\/ Generated from the exact related-target capability sources\. Do not edit\.\nexport const relatedTargetAgentCapabilityDigestsV1 = \{\n {2}ocr: "([a-f0-9]{64})",\n {2}codex: "([a-f0-9]{64})",\n\} as const;\n$/.exec(
      constants,
    );
  if (
    !match ||
    (kinds.includes("ocr") &&
      match[1] !==
        input.generatedFileDigests["review-ocr-related-context-rule.ts"]) ||
    (kinds.includes("codex") &&
      match[2] !==
        input.generatedFileDigests["review-codex-related-output-schema.ts"])
  )
    throw new Error("related_target_release_capability_digests_mismatch");
}

/** A missing Codex qualification retains OCR-only behavior. A present but
 * malformed qualification never falls back to a weaker profile. */
function verifyCodexRelatedTargetQualification(input, readRegular) {
  const record = gitText(input.actionRepo, [
    "ls-tree",
    input.actionCommitSha,
    "--",
    codexQualificationPath,
  ]);
  if (!record) return null;
  const fail = () => {
    throw new Error("related_target_codex_release_not_attested");
  };
  const data = readRegular(codexQualificationPath);
  if (data.length > 32_768) return fail();
  const fields = new Map();
  for (const line of data.toString("utf8").split("\n")) {
    if (!line || line.startsWith("#")) continue;
    const at = line.indexOf("=");
    if (at < 1 || fields.has(line.slice(0, at))) return fail();
    fields.set(line.slice(0, at), line.slice(at + 1));
  }
  const expected = {
    qualification_version: "1",
    capability: "codex-related-target.v1",
    extension_id: relatedTargetCodexContextExtensionV1.extensionId,
    canonicalizer_digest_sha256:
      relatedTargetCodexContextExtensionV1.canonicalizerDigest,
    schema_version: "codex-related-review-output.v1",
    schema_path: `${PUBLIC_GENERATED_DIRECTORY}/review-codex-related-output-schema.ts`,
    manifest_path: `${PUBLIC_GENERATED_DIRECTORY}/provider-invocation-manifest-v3.ts`,
    upstream_package: "@openai/codex@0.147.0-linux-x64",
    archive_sha256:
      "c969740cf8297e4c31905cd551efeb2c99af5080c12c236bdf825598b250139a",
    binary_path_in_archive:
      "package/vendor/x86_64-unknown-linux-musl/bin/codex",
    binary_sha256:
      "cb0a15567e9a60a5820d54b0f6ae86d504dc3805c1eab21a47f70e3eb7b73a40",
    package_version: "0.147.0",
    profile_refs: "codex-default,codex-skills-v1",
  };
  const keys = [
    ...Object.keys(expected),
    "schema_sha256",
    "manifest_sha256",
    ...codexQualificationSources.map((path) => `source_sha256.${path}`),
  ].sort();
  if (
    JSON.stringify([...fields.keys()].sort()) !== JSON.stringify(keys) ||
    Object.entries(expected).some(([key, value]) => fields.get(key) !== value)
  )
    return fail();
  if (
    fields.get("schema_sha256") !==
      input.generatedFileDigests?.["review-codex-related-output-schema.ts"] ||
    fields.get("manifest_sha256") !==
      input.generatedFileDigests?.["provider-invocation-manifest-v3.ts"]
  )
    return fail();
  for (const path of codexQualificationSources) {
    const expectedHash = fields.get(`source_sha256.${path}`);
    if (
      !digest.test(expectedHash ?? "") ||
      hash(readRegular(path)) !== expectedHash
    )
      return fail();
  }
  const integrationTest = readRegular(
    "__tests__/integration/codex-related-target-real-cli.test.ts",
  ).toString("utf8");
  if (
    !integrationTest.includes("REVIEWROUTER_CODEX_RELATED_REQUIRED") ||
    !integrationTest.includes("prepareCodexCliBeforeAuthRead") ||
    !integrationTest.includes("codex-skills-v1") ||
    !integrationTest.includes(expected.binary_sha256)
  )
    return fail();
  return Object.freeze(
    expected.profile_refs.split(",").map((profileRef) => {
      const matching = input.agentProfiles.filter(
        (agent) => agent.profileRef === profileRef,
      );
      if (
        matching.length !== 1 ||
        matching[0].agentKind !== "codex" ||
        matching[0].packageVersion !== expected.package_version ||
        matching[0].binarySha256 !== expected.binary_sha256
      )
        return fail();
      return Object.freeze({
        agentKind: "codex",
        profileRef,
        binarySha256: expected.binary_sha256,
        packageVersion: expected.package_version,
        capabilityContract: expected.capability,
        capabilityDigest: fields.get("schema_sha256"),
        manifestVersion: 3,
        manifestExtensionId: relatedTargetCodexContextExtensionV1.extensionId,
        manifestCanonicalizerDigest:
          relatedTargetCodexContextExtensionV1.canonicalizerDigest,
      });
    }),
  );
}

/** Bind the generated contract to the committed reproducible native build and
 * the agent profile. The published binary is separately checked against these
 * bytes by the native-runtime candidate workflow before publication. */
function verifyOcrRelatedTargetQualification(input, readRegular) {
  const fail = () => {
    throw new Error("related_target_release_not_attested");
  };
  const bytes = readRegular(qualificationPath);
  if (bytes.length > 16384) return fail();
  const fields = new Map();
  for (const line of bytes.toString("utf8").split("\n")) {
    if (!line || line.startsWith("#")) continue;
    const at = line.indexOf("=");
    if (at < 1 || fields.has(line.slice(0, at))) return fail();
    fields.set(line.slice(0, at), line.slice(at + 1));
  }
  const fixed = [
    "upstream",
    "upstream_commit",
    "patch_count",
    "patch_digest_sha256",
    "toolchain",
    "go_version",
    "outcome_schema_version",
    "release_version",
    "build_flags",
    "binary",
    "binary_sha256",
  ];
  const entries = listCommitDirectory(
    input.actionRepo,
    input.actionCommitSha,
    patchesPath,
  );
  if (
    !entries.length ||
    entries.length > 100 ||
    entries.some(
      (entry) =>
        entry.type !== "blob" ||
        entry.mode !== "100644" ||
        !/^[0-9]{4}-[a-z0-9-]+\.patch$/.test(entry.path),
    ) ||
    !entries.some(
      (entry) => entry.path === "0012-related-target-evidence.patch",
    )
  )
    return fail();
  const names = entries.map((entry) => entry.path).sort();
  const keys = [
    ...fixed,
    ...names.map((name) => `patch_sha256.${name}`),
  ].sort();
  if (
    JSON.stringify([...fields.keys()].sort()) !== JSON.stringify(keys) ||
    fields.get("upstream") !== "alibaba/open-code-review" ||
    fields.get("upstream_commit") !==
      "8eb83340a487b1150af00701b94f01af97e4b4d6" ||
    fields.get("toolchain") !== "go1.26.10" ||
    fields.get("go_version") !== "go1.26.10" ||
    fields.get("outcome_schema_version") !== "reviewrouter.ocr-outcome/v1" ||
    fields.get("release_version") !== "1.13.1-rr.7" ||
    fields.get("build_flags") !==
      "CGO_ENABLED=0 -trimpath -buildvcs=false -ldflags -X=main.Version=1.13.1-rr.7" ||
    fields.get("binary") !== "opencodereview" ||
    fields.get("patch_count") !== String(names.length) ||
    !digest.test(fields.get("binary_sha256") ?? "")
  )
    return fail();
  let listing = "";
  for (const name of names) {
    const actual = hash(readRegular(`${patchesPath}/${name}`));
    if (fields.get(`patch_sha256.${name}`) !== actual) return fail();
    listing += `${actual}  ${name}\n`;
  }
  if (hash(listing) !== fields.get("patch_digest_sha256")) return fail();
  const build = readRegular("tools/ocr/build.sh", true).toString("utf8");
  if (
    !/^TOOLCHAIN=go1\.26\.10$/m.test(build) ||
    !/^UPSTREAM_COMMIT=8eb83340a487b1150af00701b94f01af97e4b4d6(?:\s|$)/m.test(
      build,
    ) ||
    !/^RELEASE_VERSION=1\.13\.1-rr\.7$/m.test(build) ||
    !build.includes("TestRelatedTargetComparisonsRoundTrip")
  )
    return fail();
  const matching = input.agentProfiles.filter(
    (agent) => agent.profileRef === "ocr-related-target-v1",
  );
  if (
    matching.length !== 1 ||
    matching[0].agentKind !== "ocr" ||
    matching[0].packageVersion !== fields.get("release_version") ||
    matching[0].binarySha256 !== fields.get("binary_sha256")
  )
    return fail();
  return Object.freeze({
    agentKind: "ocr",
    profileRef: matching[0].profileRef,
    binarySha256: matching[0].binarySha256,
    packageVersion: matching[0].packageVersion,
    capabilityContract: "ocr-related-target.v1",
    capabilityDigest:
      input.generatedFileDigests?.["review-ocr-related-context-rule.ts"],
    manifestVersion: 2,
    manifestExtensionId: relatedTargetContextExtensionV1.extensionId,
    manifestCanonicalizerDigest:
      relatedTargetContextExtensionV1.canonicalizerDigest,
  });
}

export function verifyRelatedTargetReleaseProfile(input) {
  const fail = () => {
    throw new Error("related_target_release_not_attested");
  };
  const readRegular = (path, executable = false) => {
    const record = gitText(input.actionRepo, [
      "ls-tree",
      input.actionCommitSha,
      "--",
      path,
    ]);
    const expectedMode = executable ? "100755" : "100644";
    if (
      !new RegExp(`^${expectedMode} blob [a-f0-9]{40}\\t`).test(record) ||
      !record.endsWith(`\t${path}`)
    )
      return fail();
    return readCommitFile(input.actionRepo, input.actionCommitSha, path);
  };
  const hasOcr = Boolean(
    gitText(input.actionRepo, [
      "ls-tree",
      input.actionCommitSha,
      "--",
      qualificationPath,
    ]),
  );
  const ocr = hasOcr
    ? verifyOcrRelatedTargetQualification(input, readRegular)
    : null;
  const codex = verifyCodexRelatedTargetQualification(input, readRegular);
  if (!ocr && !codex) return fail();
  if (!codex)
    return bindRelatedTargetReleaseProfile(
      { ...input.relatedTargetProfile, binarySha256: ocr.binarySha256 },
      input.agentProfiles,
      input.generatedFileDigests,
    );
  const agents = [...codex, ...(ocr ? [ocr] : [])].sort((a, b) =>
    `${a.agentKind}\0${a.profileRef}`.localeCompare(
      `${b.agentKind}\0${b.profileRef}`,
    ),
  );
  verifyRelatedTargetGeneratedCapabilityDigests({
    ...input,
    agentKinds: [...new Set(agents.map((agent) => agent.agentKind))],
  });
  return bindRelatedTargetReleaseProfile(
    { version: 2, agents },
    input.agentProfiles,
    input.generatedFileDigests,
  );
}
