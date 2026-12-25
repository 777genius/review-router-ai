import { dotComInstances } from "./test-support/gitlab-instances";
import { describe, expect, it, vi } from "vitest";
import { encryptGitLabPublisherCredential } from "@reviewrouter/features-auth";
import {
  ReviewV2ScmCredentialPurpose,
  ReviewV2ScmProvider,
  ReviewV2PublicationFreshnessReadStatus,
  ReviewV2PublicationPayloadKind,
  type ReviewPublicationPermitIdentity,
  type ReviewPublicationOperationCapabilityFacts,
  type ReviewPublicationClaimTerm,
} from "@reviewrouter/features-review-publishing/v2";
import { GitLabPublicationCredentialProvider } from "./gitlab-publication-credential-provider";

const env = {
  REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "synthetic-test-key-".repeat(3),
};
const identity = {
  provisioningId: "147f7ae7-4166-4244-9dcc-3306d1e77f76",
  projectId: "123",
  accountId: "57",
  tokenId: "88",
  expiresAt: new Date("2030-01-01T00:00:00Z"),
};
const capability = {
  publicationAttemptId: "attempt",
  publicationOperationId: "operation",
  operationAttemptId: "operation-attempt",
  capabilityId: "capability",
} as ReviewPublicationOperationCapabilityFacts;
const claim = {
  claimId: "claim",
  fencingToken: 9n,
} as ReviewPublicationClaimTerm;
const permit = {
  pullRequestNumber: 5,
  reviewedHeadSha: "a".repeat(40),
  reviewRevisionHash: "b".repeat(64),
} as ReviewPublicationPermitIdentity;
const input = {
  purpose: ReviewV2ScmCredentialPurpose.Mutate,
  permit,
  capability,
  claim,
};

describe("GitLab publication credential provider", () => {
  it("opens the scoped bot client without exposing credentials to its caller", async () => {
    const row = {
      sourceBaseUrl: "https://gitlab.com",
      ...identity,
      ciphertext: encryptGitLabPublisherCredential(
        identity,
        "synthetic-bot-token",
        env,
      ),
    };
    const query = vi.fn().mockResolvedValue([row]);
    const provider = new GitLabPublicationCredentialProvider(
      { $queryRaw: query } as never,
      {
        async resolve() {
          return null;
        },
      },
      {
        async read() {
          return {
            status: ReviewV2PublicationFreshnessReadStatus.Unavailable,
            safeReason: "test",
          } as const;
        },
      },
      env,
      dotComInstances(),
    );
    const session = await provider.acquireClient(input);
    expect(provider.provider).toBe(ReviewV2ScmProvider.GitLab);
    expect(Object.keys(session).sort()).toEqual(["client", "close"]);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0]?.slice(1)).toEqual([
      ["https://gitlab.com"],
      "attempt",
      "operation",
      "operation-attempt",
      "capability",
      "claim",
      9n,
      "mutate",
    ]);
  });
  it("fails before opening a client if authority disappears or bot custody changes", async () => {
    const row = {
      sourceBaseUrl: "https://gitlab.com",
      ...identity,
      ciphertext: encryptGitLabPublisherCredential(
        identity,
        "synthetic-bot-token",
        env,
      ),
    };
    const changed = vi
      .fn()
      .mockResolvedValueOnce([row])
      .mockResolvedValueOnce([{ ...row, tokenId: "89" }]);
    const missing = vi.fn().mockResolvedValue([]);
    const make = (query: typeof changed) =>
      new GitLabPublicationCredentialProvider(
        { $queryRaw: query } as never,
        {
          async resolve() {
            return null;
          },
        },
        {
          async read() {
            return {
              status: ReviewV2PublicationFreshnessReadStatus.Unavailable,
              safeReason: "test",
            } as const;
          },
        },
        env,
        dotComInstances(),
      );
    await expect(make(changed).acquireClient(input)).rejects.toThrow(
      "gitlab_publication_credential_changed",
    );
    await expect(make(missing).acquireClient(input)).rejects.toThrow(
      "gitlab_publication_credential_unavailable",
    );
  });
  it("blocks a write if fresh publication safety or lifecycle facts are unavailable", async () => {
    const row = {
      sourceBaseUrl: "https://gitlab.com",
      ...identity,
      ciphertext: encryptGitLabPublisherCredential(
        identity,
        "synthetic-bot-token",
        env,
      ),
    };
    const query = vi.fn().mockResolvedValue([row]);
    const fetchImpl = vi.fn(
      async (url: string | URL | Request, init?: RequestInit) => {
        expect(init?.method).toBe("GET");
        return Response.json(String(url).endsWith("/user") ? { id: 57 } : []);
      },
    );
    const payload = {
      kind: ReviewV2PublicationPayloadKind.Summary as const,
      marker: "marker",
      markerHash: "m",
      bodyHash: "b",
      bodyByteCount: 1,
      body: "marker",
    };
    const provider = new GitLabPublicationCredentialProvider(
      { $queryRaw: query } as never,
      {
        async resolve() {
          return payload;
        },
      },
      {
        async read() {
          return {
            status: ReviewV2PublicationFreshnessReadStatus.Unavailable,
            safeReason: "disabled",
          } as const;
        },
      },
      env,
      dotComInstances({ fetch: fetchImpl as typeof fetch }),
    );
    const session = await provider.acquireClient(input);
    await expect(
      session.client.applyOperation({
        operation: {
          markerHash: "m",
          bodyHash: "b",
          targetCommitId: permit.reviewedHeadSha,
        } as never,
        capability,
      }),
    ).rejects.toThrow("gitlab_publication_freshness_unavailable");
    expect(fetchImpl).toHaveBeenCalled();
  });
  it("never sends a write from a reconciliation client, even with current facts", async () => {
    const row = {
      sourceBaseUrl: "https://gitlab.com",
      ...identity,
      ciphertext: encryptGitLabPublisherCredential(
        identity,
        "synthetic-bot-token",
        env,
      ),
    };
    const currentPermit = {
      ...permit,
      publicationNotAfter: new Date("2030-01-01T00:00:00Z"),
    };
    const methods: unknown[] = [];
    const provider = new GitLabPublicationCredentialProvider(
      { $queryRaw: vi.fn().mockResolvedValue([row]) } as never,
      {
        async resolve() {
          return {
            kind: ReviewV2PublicationPayloadKind.Summary as const,
            marker: "marker",
            markerHash: "m",
            bodyHash: "b",
            bodyByteCount: 1,
            body: "marker",
          };
        },
      },
      {
        async read() {
          return {
            status: ReviewV2PublicationFreshnessReadStatus.Available,
            snapshot: {
              ...currentPermit,
              baseSha: "b".repeat(40),
              mergeBaseSha: "c".repeat(40),
            },
          } as const;
        },
      },
      env,
      dotComInstances({
        fetch: (async (url: string | URL | Request, init?: RequestInit) => {
          methods.push(init?.method);
          return Response.json(String(url).endsWith("/user") ? { id: 57 } : []);
        }) as typeof fetch,
      }),
    );
    const session = await provider.acquireClient({
      ...input,
      permit: currentPermit,
      purpose: ReviewV2ScmCredentialPurpose.ReconcileOnly,
    });
    await expect(
      session.client.applyOperation({
        operation: {
          markerHash: "m",
          bodyHash: "b",
          targetCommitId: permit.reviewedHeadSha,
        } as never,
        capability,
      }),
    ).rejects.toThrow("gitlab_publication_client_read_only");
    expect(new Set(methods)).toEqual(new Set(["GET"]));
  });
});
