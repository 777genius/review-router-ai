import { afterEach, describe, expect, it, vi } from "vitest";
import {
  canonicalJson,
  ResolveReviewSafetyPolicy,
  ReviewTrustDomain,
  type ReviewRunAuthorization,
} from "@reviewrouter/features-review-run-control";
import { createReviewRunGatewayAuthority } from "./review-run-gateway-authority";

const now = new Date("2026-10-01T00:00:00.000Z");
const deadline = "2026-10-15T00:00:00.000Z";
const snapshot = {
  snapshotVersion: 3,
  configurationSource: "repository",
  configurationVersion: 7,
  workspaceConfigurationVersion: 2,
  repositoryConfigurationVersion: 7,
  effectivePolicyDigest: `sha256:${"a".repeat(64)}`,
  agent: {
    profileRef: "codex-default",
    agentKind: "codex",
    binarySha256: "a".repeat(64),
    packageVersion: "0.159.2",
    modelTransports: ["account_gateway"],
    contextGateway: true,
    cancellation: true,
  },
  agentProfileDigest: "d".repeat(64),
  producer: {
    producerReleaseId: "release",
    actionCommitSha: "b".repeat(40),
    runtimeCommitSha: "c".repeat(40),
  },
  configurationCanonicalJson: canonicalJson({ schemaVersion: 3 }),
  deadline,
  gateway: null,
};
const authorization = {
  authorizationId: "auth",
  version: 1,
  workspaceId: "workspace",
  repositoryConnectionId: "repository",
  scmRepositoryIdentityId: "scm",
  pullRequestNumber: 1,
  sourceRunId: "run",
  sourceRunAttempt: "1",
  baseSha: "a".repeat(40),
  mergeBaseSha: "b".repeat(40),
  headSha: "c".repeat(40),
  reviewRevisionHash: "d".repeat(64),
  workflowIdentityHash: "e".repeat(64),
  trustDomain: ReviewTrustDomain.TrustedManaged,
  producerReleaseId: "release",
  mutationEpoch: 1n,
  providerVoteLanes: [
    { providerKind: "codex", providerVoteIdentityHash: "f".repeat(64) },
  ],
  runtimeSnapshotCanonicalJson: canonicalJson(snapshot),
} as unknown as ReviewRunAuthorization;
const github = {
  githubInstallationId: "11",
  githubRepositoryId: "22",
  repositoryFullName: "owner/repo",
};
const gitlab = {
  projectId: "33",
  repositoryConnectionId: "repository",
  scmRepositoryIdentityId: "scm",
};

function fixture() {
  const state = {
    safety: true,
    selection: true,
    live: true,
    epoch: 1n,
    expired: false,
    tokenValid: true,
    githubBound: true,
    gitlabSelected: true,
  };
  const events: string[] = [];
  const repositoryRead = vi.fn(async (query: unknown) => {
    void query;
    return state.selection
      ? {
          fullName: "owner/repo",
          githubRepositoryId: 22n,
          installation: { githubInstallationId: 11n },
        }
      : null;
  });
  const identityRead = vi.fn(async () => ({
    provider: "github",
    normalizedSourceBaseUrl: "https://github.com",
    currentWorkspaceId: "workspace",
    currentRepositoryConnectionId: "repository",
    boundAt: now,
    unboundAt: state.githubBound ? null : now,
    externalRepositoryId: "22",
  }));
  const lockGatewaySelection = vi.fn(async () => {
    events.push("binding");
  });
  const isLive = vi.fn(async () => state.live);
  const tx = {
    $queryRaw: vi.fn(async (query: unknown) => {
      const sql = Array.isArray(query)
        ? query.join("?")
        : String((query as { sql?: string }).sql ?? "");
      if (sql.includes("pg_advisory_xact_lock")) {
        events.push("scope");
        return [{ locked: 1 }];
      }
      if (sql.includes('"GitHubInstallation"')) {
        events.push("installation");
        return [{ id: "install" }];
      }
      if (sql.includes("rr_review_run_checkout_repository_lock")) {
        events.push("repository");
        return [{ id: "repository" }];
      }
      if (sql.includes('FROM "ReviewRunAuthorization"')) {
        events.push("authorization");
        return [{ authorizationId: "auth" }];
      }
      if (sql.includes('FROM "RepositoryConnection" r'))
        return state.gitlabSelected ? [gitlab] : [];
      if (sql.includes("clock_timestamp")) return [{ now }];
      return [];
    }),
    scmRepositoryIdentity: { findUnique: identityRead },
    repositoryConnection: { findFirst: repositoryRead },
    reviewRunAuthorization: {
      findUnique: async () => ({
        ...authorization,
        state: "active",
        expiresAt: state.expired ? now : new Date(deadline),
        maxExpiresAt: new Date(deadline),
      }),
    },
    reviewMutationAuthority: {
      findUnique: async () => ({ mode: "v2_active", epoch: state.epoch }),
    },
    producerRelease: { findUnique: async () => ({ state: "registered" }) },
    reviewSafetyPolicy: {},
    reviewSafetyPolicySelector: {},
    reviewSafetyEmergencyControl: {},
  };
  const safety = vi
    .spyOn(ResolveReviewSafetyPolicy.prototype, "resolveReviewSafetyPolicy")
    .mockImplementation(async () => ({ effectAllowed: state.safety }) as never);
  const service = createReviewRunGatewayAuthority({
    prisma: {
      $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(tx),
    } as never,
    tokens: {
      verify: async () => {
        if (!state.tokenValid) throw new Error("invalid");
        return {
          authorizationId: "auth",
          expiresAt: new Date(deadline),
        } as never;
      },
    },
    clock: { now: () => now },
    digest: { digestUtf8: async () => "f".repeat(64) },
    runtimeSnapshots: {
      lockGatewaySelection,
      isLive,
      isAllocationLive: vi.fn(async () => true),
      matchesStagedCheckout: vi.fn(async () => false),
    },
    env: {},
    safetyTarget: (auth, providerTasks) => ({
      workspaceId: auth.workspaceId,
      repositoryConnectionId: auth.repositoryConnectionId,
      scmRepositoryIdentityId: auth.scmRepositoryIdentityId,
      providerTasks,
    }),
  });
  return {
    state,
    events,
    tx,
    safety,
    service,
    repositoryRead,
    identityRead,
    lockGatewaySelection,
  };
}
afterEach(() => vi.restoreAllMocks());

describe("protected Gateway checkout authority", () => {
  it("uses the existing Github SCM, safety and auth gates in the original lock order", async () => {
    const f = fixture();
    expect(
      await f.service.confirmAccountGatewayAuthority(
        "bearer",
        authorization,
        github,
      ),
    ).toBe(true);
    expect(f.events.indexOf("scope")).toBeLessThan(
      f.events.indexOf("installation"),
    );
    expect(f.events.indexOf("installation")).toBeLessThan(
      f.events.indexOf("repository"),
    );
    expect(f.events.indexOf("repository")).toBeLessThan(
      f.events.indexOf("authorization"),
    );
    expect(f.repositoryRead.mock.calls[0]![0]).toMatchObject({
      where: {
        selected: true,
        archived: false,
        installation: { is: { status: "active" } },
      },
    });
    f.state.safety = false;
    expect(
      await f.service.confirmAccountGatewayAuthority(
        "bearer",
        authorization,
        github,
      ),
    ).toBe(false);
    f.state.safety = true;
    f.state.selection = false;
    expect(
      await f.service.confirmAccountGatewayAuthority(
        "bearer",
        authorization,
        github,
      ),
    ).toBe(false);
    f.state.selection = true;
    f.state.githubBound = false;
    expect(
      await f.service.confirmAccountGatewayAuthority(
        "bearer",
        authorization,
        github,
      ),
    ).toBe(false);
  });
  it("keeps GitLab target/selection validation and denies stale epochs and expired runs", async () => {
    const f = fixture();
    expect(
      await f.service.confirmAccountGatewayAuthority(
        "bearer",
        authorization,
        undefined,
        gitlab,
      ),
    ).toBe(true);
    expect(f.lockGatewaySelection).toHaveBeenCalled();
    expect(f.events.indexOf("repository")).toBeLessThan(
      f.events.indexOf("binding"),
    );
    expect(f.events.indexOf("binding")).toBeLessThan(
      f.events.indexOf("authorization"),
    );
    f.state.gitlabSelected = false;
    expect(
      await f.service.confirmAccountGatewayAuthority(
        "bearer",
        authorization,
        undefined,
        gitlab,
      ),
    ).toBe(false);
    f.state.gitlabSelected = true;
    f.state.epoch = 2n;
    expect(
      await f.service.confirmAccountGatewayAuthority(
        "bearer",
        authorization,
        undefined,
        gitlab,
      ),
    ).toBe(false);
    f.state.epoch = 1n;
    f.state.expired = true;
    expect(
      await f.service.confirmAccountGatewayAuthority(
        "bearer",
        authorization,
        undefined,
        gitlab,
      ),
    ).toBe(false);
  });
  it("refuses invalid bearer before locking", async () => {
    const f = fixture();
    f.state.tokenValid = false;
    expect(
      await f.service.confirmAccountGatewayAuthority(
        "bad",
        authorization,
        github,
      ),
    ).toBe(false);
    expect(f.events).toEqual([]);
  });
});
