import { verifyRelatedTargetReleaseProfile } from "./review-related-target-release-profile.mjs";
import {
  lifecycleCompanionContractFile,
  projectLifecycleVerificationReleaseProfile,
} from "./review-lifecycle-release-profile.ts";
import { posix as posixPath } from "node:path";
import { bindModelDispatchReleaseProfile } from "./review-model-dispatch-release-profile.ts";
import {
  HANDOFF_MANIFEST_FILE,
  parseContextGatewayReleaseMetadata,
  parseHandoffManifest,
  parseProtocolGenerationManifest,
  PROTOCOL_GENERATION_MANIFEST_FILE,
  PUBLIC_CONTEXT_GATEWAY_BUNDLE,
  PUBLIC_CONTEXT_GATEWAY_RELEASE_METADATA,
  PUBLIC_GENERATED_DIRECTORY,
  PUBLIC_RUNTIME_BUNDLE,
  PUBLIC_REVIEW_AGENT_PROFILES,
  PUBLIC_MODEL_DISPATCH_PROFILE,
  readAgentProfileMetadata,
  sha256Digest,
} from "./review-action-v2-release-manifests.mjs";
import {
  assertAncestor,
  gitText,
  listCommitDirectory,
  readCommitFile,
} from "./git-release-artifacts.mjs";

export function verifyPublicActionReleaseCommit(input) {
  const targetDirectory = input.targetDirectory ?? PUBLIC_GENERATED_DIRECTORY;
  const runtimeEntrypointPath =
    input.runtimeEntrypointPath ?? PUBLIC_RUNTIME_BUNDLE;
  const contextGatewayEntrypointPath =
    input.contextGatewayEntrypointPath ?? PUBLIC_CONTEXT_GATEWAY_BUNDLE;
  const contextGatewayReleaseMetadataPath =
    input.contextGatewayReleaseMetadataPath ??
    PUBLIC_CONTEXT_GATEWAY_RELEASE_METADATA;
  const entries = listCommitDirectory(
    input.actionRepo,
    input.actionCommitSha,
    targetDirectory,
  );
  for (const entry of entries) {
    if (entry.type !== "blob" || entry.mode !== "100644") {
      throw new Error(
        `committed generated contract entry must be a regular file: ${entry.path}`,
      );
    }
  }
  const handoffEntry = entries.find(
    (entry) => entry.path === HANDOFF_MANIFEST_FILE,
  );
  if (!handoffEntry) {
    throw new Error(
      `public Action commit is missing ${targetDirectory}/${HANDOFF_MANIFEST_FILE}`,
    );
  }
  const handoffBytes = readCommitFile(
    input.actionRepo,
    input.actionCommitSha,
    posixPath.join(targetDirectory, HANDOFF_MANIFEST_FILE),
  );
  const handoff = parseHandoffManifest(handoffBytes.toString("utf8"));
  const expectedFiles = [
    ...Object.keys(handoff.generatedFileDigests),
    HANDOFF_MANIFEST_FILE,
  ].sort();
  const actualFiles = entries.map((entry) => entry.path).sort();
  if (JSON.stringify(actualFiles) !== JSON.stringify(expectedFiles)) {
    throw new Error(
      "committed generated target contains missing or unmanaged files",
    );
  }
  for (const file of Object.keys(handoff.generatedFileDigests)) {
    const bytes = readCommitFile(
      input.actionRepo,
      input.actionCommitSha,
      posixPath.join(targetDirectory, file),
    );
    if (sha256Digest(bytes) !== handoff.generatedFileDigests[file]) {
      throw new Error(`committed generated file digest mismatch: ${file}`);
    }
  }
  // This descriptor comes from committed bytes already bound by the handoff.
  const {
    prDescriptionProfile,
    relatedTargetProfile,
    relatedTargetCodexProfile,
    contextToolsProfile,
    reviewerPlanProfile,
    lifecycleVerificationProfile: declaredProfile,
  } = parseProtocolGenerationManifest(
    readCommitFile(
      input.actionRepo,
      input.actionCommitSha,
      posixPath.join(targetDirectory, PROTOCOL_GENERATION_MANIFEST_FILE),
    ).toString("utf8"),
  );
  const lifecycleVerificationProfile =
    projectLifecycleVerificationReleaseProfile({
      generatedFileDigests: handoff.generatedFileDigests,
      declaredProfile,
      ...(Object.hasOwn(
        handoff.generatedFileDigests,
        lifecycleCompanionContractFile,
      )
        ? {
            bytes: readCommitFile(
              input.actionRepo,
              input.actionCommitSha,
              posixPath.join(targetDirectory, lifecycleCompanionContractFile),
            ),
          }
        : {}),
    });
  assertAncestor(
    input.actionRepo,
    handoff.expectedPublicActionBaseCommit,
    input.actionCommitSha,
  );
  if (handoff.expectedPublicActionBaseCommit === input.actionCommitSha) {
    throw new Error(
      "public Action release commit must follow the expected base commit",
    );
  }
  const runtimeBytes = readCommitFile(
    input.actionRepo,
    input.actionCommitSha,
    runtimeEntrypointPath,
  );
  const contextGatewayBytes = readCommitFile(
    input.actionRepo,
    input.actionCommitSha,
    contextGatewayEntrypointPath,
  );
  assertRegularReleaseArtifacts({
    actionRepo: input.actionRepo,
    actionCommitSha: input.actionCommitSha,
    runtimeEntrypointPath,
    contextGatewayEntrypointPath,
    contextGatewayReleaseMetadataPath,
  });
  const contextGatewayReleaseMetadata = parseContextGatewayReleaseMetadata(
    readCommitFile(
      input.actionRepo,
      input.actionCommitSha,
      contextGatewayReleaseMetadataPath,
    ).toString("utf8"),
  );
  if (
    contextGatewayReleaseMetadata.contextGatewayEntrypointPath !==
      contextGatewayEntrypointPath ||
    contextGatewayReleaseMetadata.contextGatewayEntrypointDigest !==
      sha256Digest(contextGatewayBytes)
  ) {
    throw new Error(
      "context gateway release metadata does not match the committed bundle",
    );
  }
  const agentProfiles = readAgentProfileMetadata(
    JSON.parse(
      readCommitFile(
        input.actionRepo,
        input.actionCommitSha,
        PUBLIC_REVIEW_AGENT_PROFILES,
      ).toString("utf8"),
    ),
  );
  const verifiedRelatedTargetProfile =
    relatedTargetProfile === undefined &&
    relatedTargetCodexProfile === undefined
      ? undefined
      : verifyRelatedTargetReleaseProfile({
          actionRepo: input.actionRepo,
          actionCommitSha: input.actionCommitSha,
          relatedTargetProfile,
          relatedTargetCodexProfile,
          agentProfiles,
          generatedFileDigests: handoff.generatedFileDigests,
        });
  // Query the exact entry without recursion: even an empty committed tree is
  // present metadata and must not acquire the historical-absence meaning.
  const policyRecord = gitText(input.actionRepo, [
    "ls-tree",
    "-z",
    input.actionCommitSha,
    "--",
    PUBLIC_MODEL_DISPATCH_PROFILE,
  ]);
  let modelDispatchProfile;
  if (policyRecord) {
    const records = policyRecord.split("\0").filter(Boolean);
    const [metadata, entryPath] = records[0].split("\t");
    const [mode, type] = metadata.split(" ");
    if (
      records.length !== 1 ||
      entryPath !== PUBLIC_MODEL_DISPATCH_PROFILE ||
      type !== "blob" ||
      mode !== "100644"
    )
      throw new Error(
        `committed release artifact must be a regular file: ${PUBLIC_MODEL_DISPATCH_PROFILE}`,
      );
    const bytes = readCommitFile(
      input.actionRepo,
      input.actionCommitSha,
      PUBLIC_MODEL_DISPATCH_PROFILE,
    );
    if (bytes.length > 16_384)
      throw new Error("model dispatch release profile is oversized");
    modelDispatchProfile = bindModelDispatchReleaseProfile(
      JSON.parse(bytes.toString("utf8")),
      handoff.generatedFileDigests,
      agentProfiles,
    );
  }
  return Object.freeze({
    ...(verifiedRelatedTargetProfile === undefined
      ? {}
      : { relatedTargetProfile: verifiedRelatedTargetProfile }),
    ...(modelDispatchProfile === undefined ? {} : { modelDispatchProfile }),
    ...(lifecycleVerificationProfile === undefined
      ? {}
      : { lifecycleVerificationProfile }),
    ...(contextToolsProfile === undefined ? {} : { contextToolsProfile }),
    ...(reviewerPlanProfile === undefined ? {} : { reviewerPlanProfile }),
    ...(prDescriptionProfile === undefined ? {} : { prDescriptionProfile }),
    agentProfiles,
    handoff,
    handoffBytes,
    handoffDigest: sha256Digest(handoffBytes),
    runtimeEntrypointPath,
    runtimeEntrypointDigest: sha256Digest(runtimeBytes),
    contextGatewayEntrypointPath,
    contextGatewayEntrypointDigest:
      contextGatewayReleaseMetadata.contextGatewayEntrypointDigest,
    contextGatewayPolicyVersion:
      contextGatewayReleaseMetadata.contextGatewayPolicyVersion,
    contextGatewayReleaseMetadata,
    contextGatewayReleaseMetadataPath,
  });
}

function assertRegularReleaseArtifacts(input) {
  const paths = [
    { path: PUBLIC_REVIEW_AGENT_PROFILES, allowedModes: new Set(["100644"]) },
    {
      path: input.runtimeEntrypointPath,
      allowedModes: new Set(["100644", "100755"]),
    },
    {
      path: input.contextGatewayEntrypointPath,
      allowedModes: new Set(["100644", "100755"]),
    },
    {
      path: input.contextGatewayReleaseMetadataPath,
      allowedModes: new Set(["100644"]),
    },
  ];
  const directories = [
    ...new Set(paths.map((entry) => posixPath.dirname(entry.path))),
  ];
  if (directories.includes(".")) {
    throw new Error(
      "committed release artifacts must be stored below a directory",
    );
  }
  const entries = directories.flatMap((directory) =>
    listCommitDirectory(input.actionRepo, input.actionCommitSha, directory).map(
      (entry) => ({
        ...entry,
        fullPath: posixPath.join(directory, entry.path),
      }),
    ),
  );
  for (const expected of paths) {
    const entry = entries.find(
      (candidate) => candidate.fullPath === expected.path,
    );
    if (
      !entry ||
      entry.type !== "blob" ||
      !expected.allowedModes.has(entry.mode)
    ) {
      throw new Error(
        `committed release artifact must be a regular file: ${expected.path}`,
      );
    }
  }
}
