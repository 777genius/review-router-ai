import { describe, expect, it } from "vitest";
import {
  canonicalJson,
  ProducerReleaseState,
  ReviewProviderKind,
} from "@reviewrouter/features-review-run-control";
import {
  relatedTargetAgentCapabilityDigestsV1 as digests,
  relatedTargetContextExtensionV1 as ocrExt,
  relatedTargetCodexContextExtensionV1 as codexExt,
  reviewActionV2PublishedSchemaDigest as schemaDigest,
} from "@reviewrouter/protocol-review-action-v2";
import type { ReviewPublicationPermitIdentity } from "@reviewrouter/features-review-publishing/v2";
import { createRelatedTargetVotePolicyReader } from "./review-related-target-vote-policy";

type Kind = "ocr" | "codex";
function fixture(kinds: readonly Kind[], legacy = false) {
  const profiles = kinds.map((kind) => ({
    profileRef: `${kind}-approved`,
    agentKind: kind,
    binarySha256: (kind === "ocr" ? "a" : "b").repeat(64),
    packageVersion: "1.2.3",
    modelTransports: ["account_gateway"],
    contextGateway: kind === "codex",
    cancellation: true,
  }));
  const reviewers = profiles.map((agentProfile, i) => ({
    reviewerId: `reviewer-${i}`,
    providerIndex: i,
    providerVoteIdentityHash: String(i + 1).repeat(64),
    required: true,
    transport: { kind: "account_gateway", allocationId: "allocation-0" },
    requestedModel: `model-${i}`,
    reasoningEffort: "high",
    agenticContext: true,
    fastMode: false,
    agentProfile,
    agentProfileDigest: "d".repeat(64),
    concurrencyGroupId: "allocation-0",
    investigationGrant: null,
  }));
  const snapshot = {
    snapshotVersion: 4,
    configurationSource: "workspace",
    configurationVersion: 1,
    workspaceConfigurationVersion: 1,
    repositoryConfigurationVersion: null,
    effectivePolicyDigest: `sha256:${"c".repeat(64)}`,
    producer: {
      producerReleaseId: "release",
      actionCommitSha: "d".repeat(40),
      runtimeCommitSha: "e".repeat(40),
    },
    configurationCanonicalJson: canonicalJson({
      schemaVersion: 3,
      providers: reviewers.map((row) => ({
        authMode: "codex_account_gateway",
        gatewayBindingId: "binding",
        gatewayProfileRef: "profile",
        model: row.requestedModel,
        reasoningEffort: "high",
        agenticContext: true,
        fastMode: false,
        ...(new Set(kinds).size > 1
          ? { agentProfileRef: row.agentProfile.profileRef }
          : {}),
      })),
    }),
    deadline: "2026-10-29T00:00:00.000Z",
    primaryReviewerId: "reviewer-0",
    maxParallelReviewers: kinds.length,
    inlineMinAgreement: kinds.length,
    reviewers,
    allocations: [
      {
        allocationId: "allocation-0",
        bindingId: "binding",
        connectionId: "connection",
        bindingRevision: 1,
        policySubject: "binding",
        policyRevision: 1,
        permittedAccountRef: "account",
        profileRef: "profile",
        invocationId: "invocation",
        attemptId: "attempt",
        operationId: "operation",
        expectedAuthorizationEpoch: 1,
        limits: {
          requests: 8,
          concurrency: 2,
          requestBytes: 16384,
          outputBytes: 16384,
          tokens: 500,
        },
      },
    ],
  };
  const scope = {
    workspaceId: "w",
    repositoryConnectionId: "r",
    scmRepositoryIdentityId: "s",
    pullRequestNumber: 1,
  };
  const permit = {
    ...scope,
    authorizationId: "auth",
    producerReleaseId: "release",
    reviewedHeadSha: "a".repeat(40),
    reviewRevisionHash: "b".repeat(64),
  } as ReviewPublicationPermitIdentity;
  const authorization = {
    ...scope,
    authorizationId: "auth",
    producerReleaseId: "release",
    headSha: permit.reviewedHeadSha,
    reviewRevisionHash: permit.reviewRevisionHash,
    schemaDigest,
    runtimeSnapshotCanonicalJson: canonicalJson(snapshot),
    providerVoteLanes: reviewers.map((row, i) => ({
      providerKind:
        kinds[i] === "ocr" ? ReviewProviderKind.Ocr : ReviewProviderKind.Codex,
      providerVoteIdentityHash: row.providerVoteIdentityHash,
    })),
  };
  const agents = profiles
    .map((profile) => ({
      agentKind: profile.agentKind,
      profileRef: profile.profileRef,
      binarySha256: profile.binarySha256,
      packageVersion: profile.packageVersion,
      capabilityContract: `${profile.agentKind}-related-target.v1`,
      capabilityDigest: digests[profile.agentKind],
      manifestVersion: profile.agentKind === "ocr" ? 2 : 3,
      manifestExtensionId:
        profile.agentKind === "ocr" ? ocrExt.extensionId : codexExt.extensionId,
      manifestCanonicalizerDigest:
        profile.agentKind === "ocr"
          ? ocrExt.canonicalizerDigest
          : codexExt.canonicalizerDigest,
    }))
    .sort((a, b) =>
      `${a.agentKind}\0${a.profileRef}`.localeCompare(
        `${b.agentKind}\0${b.profileRef}`,
      ),
    );
  const release = {
    producerReleaseId: "release",
    state: ProducerReleaseState.Registered,
    schemaDigest,
    actionCommitSha: "d".repeat(40),
    runtimeCommitSha: "e".repeat(40),
    agentProfiles: profiles,
    relatedTargetProfile: legacy
      ? { ...ocrExt, binarySha256: profiles[0]!.binarySha256 }
      : { version: 2, agents },
  };
  const read = (qualifiedCapabilityDigests?: {
    ocr?: string;
    codex?: string;
  }) =>
    createRelatedTargetVotePolicyReader({
      authorizations: {
        findReviewRunAuthorizationById: async () => authorization as never,
      },
      releases: { findProducerReleaseById: async () => release as never },
      ...(qualifiedCapabilityDigests ? { qualifiedCapabilityDigests } : {}),
    })(permit);
  return { read, release, reviewers };
}

describe("worker qualified related-target votes", () => {
  it.each([["ocr"], ["codex"], ["ocr", "codex"]] as const)(
    "requires exact qualified per-agent contracts for %s",
    async (...kinds) => {
      const f = fixture(kinds);
      expect(await f.read()).toBeNull();
      const q = {
        ...(kinds.includes("ocr" as never) ? { ocr: digests.ocr } : {}),
        ...(kinds.includes("codex" as never) ? { codex: digests.codex } : {}),
      };
      expect(await f.read(q)).toEqual({
        voteIds: f.reviewers.map((x) => x.providerVoteIdentityHash),
        inlineMinAgreement: kinds.length,
      });
      expect(
        await f.read({
          ...q,
          ...(kinds.includes("codex" as never)
            ? { codex: "f".repeat(64) }
            : { ocr: "f".repeat(64) }),
        }),
      ).toBeNull();
      const profile = f.release.relatedTargetProfile as {
        agents: Array<{ manifestCanonicalizerDigest: string }>;
      };
      profile.agents[0]!.manifestCanonicalizerDigest = "f".repeat(64);
      expect(await f.read(q)).toBeNull();
    },
  );
  it("keeps a registered legacy OCR profile working without V2 qualification", async () => {
    const f = fixture(["ocr"], true);
    expect(await f.read()).toEqual({
      voteIds: [f.reviewers[0]!.providerVoteIdentityHash],
      inlineMinAgreement: 1,
    });
  });
  it("rejects a revoked release, altered runtime commit and unregistered binary", async () => {
    const q = { ocr: digests.ocr, codex: digests.codex };
    const revoked = fixture(["ocr", "codex"]);
    (revoked.release as { state: ProducerReleaseState }).state =
      ProducerReleaseState.Revoked;
    expect(await revoked.read(q)).toBeNull();
    const altered = fixture(["ocr", "codex"]);
    altered.release.runtimeCommitSha = "f".repeat(40);
    expect(await altered.read(q)).toBeNull();
    const unregistered = fixture(["ocr", "codex"]);
    unregistered.release.agentProfiles[1]!.binarySha256 = "f".repeat(64);
    expect(await unregistered.read(q)).toBeNull();
  });
});
