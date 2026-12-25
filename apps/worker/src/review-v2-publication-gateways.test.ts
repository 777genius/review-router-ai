import { assertUnreservedCheckIdentity } from "@reviewrouter/features-sdk-growth-authority";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  ReviewPublicationEffectStrategy,
  ReviewPublicationClaimState,
  ReviewPublicationExternalEffectKind,
  ReviewPublicationKind,
  ReviewPublicationOperationRole,
  ReviewPublicationOperationState,
  ReviewPublicationReceiptStatus,
  CanonicalReviewPublicationRenderPolicyVersion,
  ReviewPublicationProjectionCoverage,
  ReviewPublicationOccurrenceState,
  renderCanonicalReviewPublication,
  renderReviewPrDescription,
  reviewPrDescriptionStartMarker,
} from "@reviewrouter/features-review-publishing/v2";
import {
  CapabilityAudience,
  CapabilityKind,
  ConfiguredCapabilityKeyRing,
  JoseRotatingCapabilityCodec,
} from "@reviewrouter/platform-signed-capabilities";
import {
  type ReviewV2ProviderCredentialPort,
  type ReviewV2ProviderPublicationClientPort,
} from "@reviewrouter/features-review-publishing/v2";
import {
  ProviderNeutralReviewV2ScmCredentialRouter,
  RotatingReviewV2OperationCapabilityIssuer,
  SignedReviewV2OperationCapabilityVerifier,
  GitHubReviewV2PublicationClient,
  readGitHubReviewV2LiveRevision,
  type GitHubInstallationClient,
} from "@reviewrouter/features-review-publishing/v2/composition";
import {
  ReviewV2PublicationPayloadKind,
  type ReviewV2PublicationPayload,
} from "@reviewrouter/features-review-publishing/v2";

import {
  ReviewV2ScmMutationFailureOutcome,
  ReviewV2ScmCredentialPurpose,
  ReviewV2ScmProvider,
} from "@reviewrouter/features-review-publishing/v2";

describe("protocol v2 provider-neutral SCM gateways", () => {
  it.each([
    [ReviewV2ScmProvider.GitHub, ReviewV2ScmCredentialPurpose.Mutate],
    [ReviewV2ScmProvider.GitHub, ReviewV2ScmCredentialPurpose.ReconcileOnly],
    [ReviewV2ScmProvider.GitLab, ReviewV2ScmCredentialPurpose.Mutate],
    [ReviewV2ScmProvider.GitLab, ReviewV2ScmCredentialPurpose.ReconcileOnly],
  ] as const)(
    "routes %s %s through a verified, purpose-scoped credential session",
    async (provider, purpose) => {
      const acquired: unknown[] = [];
      const lifecycle: string[] = [];
      const client = { ...fakeClient(), privateToken: "fixture-only-token" };
      const credentials: ReviewV2ProviderCredentialPort = {
        provider,
        async acquireClient(input) {
          lifecycle.push("acquire");
          acquired.push(input);
          return {
            client,
            async close() {
              lifecycle.push("close");
            },
          };
        },
      };
      const router = new ProviderNeutralReviewV2ScmCredentialRouter(
        [credentials],
        {
          async verify() {
            lifecycle.push("verify");
          },
        },
      );

      const session = await router.acquire({
        provider,
        purpose,
        permit: permit(),
        operation: operation(),
        capability: capability(),
        claim: claim(),
        signedCapability: signedCapability(),
      });
      expect(session.purpose).toBe(purpose);
      expect("applyOperation" in session.gateway).toBe(
        purpose === ReviewV2ScmCredentialPurpose.Mutate,
      );
      expect(Object.keys(session.gateway).sort()).toEqual(
        purpose === ReviewV2ScmCredentialPurpose.Mutate
          ? ["applyOperation", "findAllByMarker", "markStaleOrDelete"]
          : ["findAllByMarker", "markStaleOrDelete"],
      );
      expect(acquired).toEqual([
        { purpose, permit: permit(), capability: capability(), claim: claim() },
      ]);
      expect(lifecycle).toEqual(["verify", "acquire"]);
      await session.close();
      expect(lifecycle).toEqual(["verify", "acquire", "close"]);
      expect(collectKeys(acquired)).not.toContainEqual(
        expect.stringMatching(/^(?:token|secret|credential)$/i),
      );
    },
  );

  it("fails closed for missing and duplicate provider credential adapters", async () => {
    expect(
      () =>
        new ProviderNeutralReviewV2ScmCredentialRouter(
          [
            credentialProvider(ReviewV2ScmProvider.GitHub),
            credentialProvider(ReviewV2ScmProvider.GitHub),
          ],
          allowingCapabilityVerifier,
        ),
    ).toThrow("review_v2_scm_credential_provider_duplicate");

    const router = new ProviderNeutralReviewV2ScmCredentialRouter(
      [],
      allowingCapabilityVerifier,
    );
    await expect(
      router.acquire({
        provider: ReviewV2ScmProvider.GitLab,
        purpose: ReviewV2ScmCredentialPurpose.Mutate,
        permit: permit(),
        operation: operation(),
        capability: capability(),
        claim: claim(),
        signedCapability: signedCapability(),
      }),
    ).rejects.toThrow("review_v2_scm_credential_provider_missing");
  });

  it("verifies an issued operation capability before credential acquisition", async () => {
    const boundary = capabilityBoundary();
    const signed = await boundary.issuer.issue(capabilityInput());
    const providerCalls: unknown[] = [];
    const provider: ReviewV2ProviderCredentialPort = {
      provider: ReviewV2ScmProvider.GitHub,
      async acquireClient(input) {
        providerCalls.push(input);
        return { client: fakeClient(), async close() {} };
      },
    };
    const router = new ProviderNeutralReviewV2ScmCredentialRouter(
      [provider],
      boundary.verifier,
    );

    await expect(
      router.acquire({
        ...capabilityInput(),
        provider: ReviewV2ScmProvider.GitHub,
        purpose: ReviewV2ScmCredentialPurpose.Mutate,
        signedCapability: signed,
      }),
    ).resolves.toMatchObject({
      purpose: ReviewV2ScmCredentialPurpose.Mutate,
    });
    expect(providerCalls).toHaveLength(1);
    expect(collectKeys(providerCalls)).not.toContain("signedCapability");
    expect(collectKeys(providerCalls)).not.toContain("token");
  });

  it("rejects a tampered operation capability before provider credentials are acquired", async () => {
    const boundary = capabilityBoundary();
    const signed = await boundary.issuer.issue(capabilityInput());
    const providerCalls: unknown[] = [];
    const router = new ProviderNeutralReviewV2ScmCredentialRouter(
      [
        {
          provider: ReviewV2ScmProvider.GitHub,
          async acquireClient() {
            providerCalls.push(true);
            return { client: fakeClient(), async close() {} };
          },
        },
      ],
      boundary.verifier,
    );

    await expect(
      router.acquire({
        ...capabilityInput(),
        provider: ReviewV2ScmProvider.GitHub,
        purpose: ReviewV2ScmCredentialPurpose.Mutate,
        signedCapability: {
          ...signed,
          token: tamperSignature(signed.token),
        },
      }),
    ).rejects.toThrow();
    expect(providerCalls).toEqual([]);
  });

  it("rejects a moved permit head before credential acquisition or SCM queries", async () => {
    const boundary = capabilityBoundary();
    const signed = await boundary.issuer.issue(capabilityInput());
    const providerCalls: unknown[] = [];
    const router = new ProviderNeutralReviewV2ScmCredentialRouter(
      [
        {
          provider: ReviewV2ScmProvider.GitHub,
          async acquireClient() {
            providerCalls.push(true);
            return { client: fakeClient(), async close() {} };
          },
        },
      ],
      boundary.verifier,
    );

    await expect(
      router.acquire({
        ...capabilityInput(),
        permit: { ...permit(), reviewedHeadSha: hash("9") },
        provider: ReviewV2ScmProvider.GitHub,
        purpose: ReviewV2ScmCredentialPurpose.Mutate,
        signedCapability: signed,
      }),
    ).rejects.toThrow("review_v2_operation_capability_context_mismatch");
    expect(providerCalls).toEqual([]);
  });

  it.each([
    {
      name: "claim fence",
      expected: () => ({ claim: { ...claim(), fencingToken: 2n } }),
    },
    {
      name: "body",
      expected: () => ({ operation: { ...operation(), bodyHash: hash("9") } }),
    },
    {
      name: "target",
      expected: () => ({
        operation: { ...operation(), targetCommitId: hash("9") },
      }),
    },
  ])(
    "rejects a capability bound to a different $name",
    async ({ expected }) => {
      const boundary = capabilityBoundary();
      const signed = await boundary.issuer.issue(capabilityInput());

      await expect(
        boundary.verifier.verify({
          ...capabilityInput(),
          ...expected(),
          signedCapability: signed,
        }),
      ).rejects.toThrow();
    },
  );

  it("rejects the right claims signed for the wrong audience", async () => {
    const boundary = capabilityBoundary();
    const signed = await boundary.issuer.issue(capabilityInput());
    const claims = await boundary.codec.verify({
      token: signed.token,
      expectedIssuer: capabilityIssuer,
      expectedAudience: CapabilityAudience.ReviewPublicationOperation,
      expectedKind: CapabilityKind.PublicationOperation,
      now: boundary.clock.now(),
    });
    const wrongAudience = await boundary.codec.sign({
      ...claims,
      audience: CapabilityAudience.ReviewPublicationClaim,
    });

    await expect(
      boundary.verifier.verify({
        ...capabilityInput(),
        signedCapability: wrongAudience,
      }),
    ).rejects.toMatchObject({ code: "wrong_audience" });
  });

  it("rejects an expired operation capability", async () => {
    const boundary = capabilityBoundary();
    const signed = await boundary.issuer.issue(capabilityInput());
    boundary.clock.current = new Date("2026-07-23T12:30:01.000Z");

    await expect(
      boundary.verifier.verify({
        ...capabilityInput(),
        signedCapability: signed,
      }),
    ).rejects.toThrow();
  });

  it("accepts a persisted old signing key during its rotation window", async () => {
    const boundary = capabilityBoundary({
      activeKeyId: "key-2",
      oldKeyVerifyUntil: new Date("2026-07-23T13:00:00.000Z"),
    });
    const signed = await boundary.issuer.issue(capabilityInput());

    expect(signed.signingKeyId).toBe("key-1");
    await expect(
      boundary.verifier.verify({
        ...capabilityInput(),
        signedCapability: signed,
      }),
    ).resolves.toBeUndefined();
  });

  it("reads a stable live GitHub base, head, and merge base and rejects movement", async () => {
    const stable = githubRevisionClient([hash("a"), hash("a")]);
    await expect(
      readGitHubReviewV2LiveRevision(stable, githubRepository, permit()),
    ).resolves.toEqual({
      baseSha: hash("0"),
      mergeBaseSha: hash("3"),
      headSha: hash("a"),
      reviewRevisionHash: digest({
        workspaceId: "workspace-1",
        repositoryConnectionId: "repository-1",
        scmRepositoryIdentityId: "identity-1",
        pullRequestNumber: 42,
        baseSha: hash("0"),
        mergeBaseSha: hash("3"),
        headSha: hash("a"),
      }),
    });

    await expect(
      readGitHubReviewV2LiveRevision(
        githubRevisionClient([hash("a"), hash("9")]),
        githubRepository,
        permit(),
      ),
    ).resolves.toBeNull();
  });

  it("fully paginates review comments and hashes observed review facts", async () => {
    const marker = "<!-- review-router:review-1 -->";
    const firstPage = Array.from({ length: 100 }, (_, index) =>
      githubReviewComment(index + 1),
    );
    const secondPage = [githubReviewComment(101)];
    const expectedComments = [...firstPage, ...secondPage].map((comment) => ({
      path: comment.path,
      line: comment.line,
      startLine: null,
      body: comment.body,
    }));
    const requests: Array<Readonly<Record<string, unknown>>> = [];
    const octokit: GitHubInstallationClient = {
      async request(route, parameters = {}) {
        requests.push({ route, ...parameters });
        if (route.endsWith("/reviews")) {
          return {
            data: [
              {
                id: 7,
                body: marker,
                commit_id: hash("9"),
                state: "PENDING",
                user: { login: "review-router[bot]" },
                app: { slug: "review-router" },
              },
            ],
          };
        }
        const page = parameters.page;
        return { data: page === 1 ? firstPage : secondPage };
      },
      async graphql() {
        throw new Error("unexpected_graphql_call");
      },
    };
    const payload = {
      kind: ReviewV2PublicationPayloadKind.PendingReviewCreate,
      marker,
      markerHash: hash("1"),
      bodyHash: digest({
        body: marker,
        commitId: hash("9"),
        comments: expectedComments,
      }),
      bodyByteCount: Buffer.byteLength(marker, "utf8"),
      body: marker,
      comments: expectedComments,
    } as const;
    const client = githubPublicationClient(octokit, payload);
    const result = await client.findAllByMarker({
      operation: reviewOperation(),
      cursor: null,
    });
    expect(requests.filter((request) => request.page === 2)).toHaveLength(1);
    expect(result.objects).toEqual([
      expect.objectContaining({
        externalObjectId: "review:7",
        bodyHash: payload.bodyHash,
        observedObjectHash: digest({
          commitId: hash("9"),
          author: "review-router[bot]",
          app: "review-router",
          state: "PENDING",
          body: marker,
          comments: expectedComments,
        }),
      }),
    ]);
  });

  it("restores canonical line coordinates omitted by pending GitHub reviews", async () => {
    const marker = "<!-- review-router:review-pending -->";
    const expectedComments = [
      {
        path: "src/access-policy.js",
        line: 42,
        startLine: null,
        body: `finding\n${marker}:finding-1`,
      },
    ] as const;
    const payload = {
      kind: ReviewV2PublicationPayloadKind.PendingReviewCreate,
      marker,
      markerHash: hash("1"),
      bodyHash: digest({
        body: marker,
        commitId: hash("9"),
        comments: expectedComments,
      }),
      bodyByteCount: Buffer.byteLength(marker, "utf8"),
      body: marker,
      comments: expectedComments,
    } as const;
    const client = githubPublicationClient(
      pendingReviewClient(marker, {
        path: expectedComments[0].path,
        body: expectedComments[0].body,
        line: null,
        original_line: null,
        start_line: null,
        original_start_line: null,
        position: 4,
        original_position: 4,
      }),
      payload,
    );

    await expect(
      client.findAllByMarker({
        operation: reviewOperation(),
        cursor: null,
      }),
    ).resolves.toEqual({
      objects: [
        expect.objectContaining({
          externalObjectId: "review:7",
          bodyHash: payload.bodyHash,
        }),
      ],
      nextCursor: null,
    });
  });

  it("matches duplicate pending comments as a canonical multiset", async () => {
    const marker = "<!-- review-router:review-duplicates -->";
    const commentBody = `finding\n${marker}:finding-1`;
    const expectedComments = [42, 43].map((line) => ({
      path: "src/access-policy.js",
      line,
      startLine: null,
      body: commentBody,
    }));
    const payload = {
      kind: ReviewV2PublicationPayloadKind.PendingReviewCreate,
      marker,
      markerHash: hash("1"),
      bodyHash: digest({
        body: marker,
        commitId: hash("9"),
        comments: expectedComments,
      }),
      bodyByteCount: Buffer.byteLength(marker, "utf8"),
      body: marker,
      comments: expectedComments,
    } as const;
    const client = githubPublicationClient(
      pendingReviewClient(
        marker,
        expectedComments.map((comment, index) => ({
          path: comment.path,
          body: comment.body,
          line: null,
          original_line: null,
          start_line: null,
          original_start_line: null,
          position: index + 4,
          original_position: index + 4,
        })),
      ),
      payload,
    );

    const result = await client.findAllByMarker({
      operation: reviewOperation(),
      cursor: null,
    });

    expect(result.objects).toEqual([
      expect.objectContaining({ bodyHash: payload.bodyHash }),
    ]);
  });

  it("does not accept a pending review as a submitted review", async () => {
    const marker = "<!-- review-router:review-submitted -->";
    const comments = [
      {
        path: "src/access-policy.js",
        line: 42,
        startLine: null,
        body: `finding\n${marker}:finding-1`,
      },
    ] as const;
    const payload = {
      kind: ReviewV2PublicationPayloadKind.SubmittedReview,
      marker,
      markerHash: hash("1"),
      bodyHash: digest({ body: marker, commitId: hash("9"), comments }),
      bodyByteCount: Buffer.byteLength(marker, "utf8"),
      body: marker,
      comments,
    } as const;
    const client = githubPublicationClient(
      pendingReviewClient(marker, [
        {
          path: comments[0].path,
          body: comments[0].body,
          line: null,
          original_line: null,
          start_line: null,
          original_start_line: null,
        },
      ]),
      payload,
    );

    await expect(
      client.findAllByMarker({
        operation: reviewOperation(),
        cursor: null,
      }),
    ).resolves.toEqual({ objects: [], nextCursor: null });
  });

  it("classifies a marker-matched pending review with conflicting coordinates as stale", async () => {
    const marker = "<!-- review-router:review-conflict -->";
    const expectedComments = [
      {
        path: "src/access-policy.js",
        line: 42,
        startLine: null,
        body: `finding\n${marker}:finding-1`,
      },
    ] as const;
    const payload = {
      kind: ReviewV2PublicationPayloadKind.PendingReviewCreate,
      marker,
      markerHash: hash("1"),
      bodyHash: digest({
        body: marker,
        commitId: hash("9"),
        comments: expectedComments,
      }),
      bodyByteCount: Buffer.byteLength(marker, "utf8"),
      body: marker,
      comments: expectedComments,
    } as const;
    const client = githubPublicationClient(
      pendingReviewClient(marker, {
        path: expectedComments[0].path,
        body: expectedComments[0].body,
        line: 43,
        original_line: 43,
        start_line: null,
        original_start_line: null,
      }),
      payload,
    );

    const result = await client.findAllByMarker({
      operation: reviewOperation(),
      cursor: null,
    });

    expect(result.objects).toEqual([
      expect.objectContaining({
        externalObjectId: "review:7",
        markerHash: payload.markerHash,
      }),
    ]);
    expect(result.objects[0]?.bodyHash).not.toBe(payload.bodyHash);
  });

  it("deletes an obsolete pending review idempotently before replacement", async () => {
    const marker = "<!-- review-router:review-stale -->";
    const requests: Array<{
      readonly route: string;
      readonly reviewId: unknown;
    }> = [];
    const payload = {
      kind: ReviewV2PublicationPayloadKind.PendingReviewCreate,
      marker,
      markerHash: hash("1"),
      bodyHash: hash("2"),
      bodyByteCount: Buffer.byteLength(marker, "utf8"),
      body: marker,
      comments: [],
    } as const;
    const client = githubPublicationClient(
      {
        async request(route, parameters = {}) {
          requests.push({ route, reviewId: parameters.review_id });
          return { data: {} };
        },
        async graphql<T = unknown>(): Promise<T> {
          throw new Error("unexpected_graphql_call");
        },
      },
      payload,
    );

    await expect(
      client.markStaleOrDelete({
        operation: reviewOperation(),
        canonicalExternalObjectId: "review:7",
        duplicateExternalObjectIds: ["review:8"],
        compensateCanonical: true,
      }),
    ).resolves.toBe(ReviewPublicationReceiptStatus.Compensated);
    expect(requests).toEqual([
      {
        route:
          "DELETE /repos/{owner}/{repo}/pulls/{pull_number}/reviews/{review_id}",
        reviewId: 7,
      },
      {
        route:
          "DELETE /repos/{owner}/{repo}/pulls/{pull_number}/reviews/{review_id}",
        reviewId: 8,
      },
    ]);
  });

  it("treats an already deleted pending review as successful cleanup", async () => {
    const marker = "<!-- review-router:review-stale-404 -->";
    const payload = {
      kind: ReviewV2PublicationPayloadKind.PendingReviewCreate,
      marker,
      markerHash: hash("1"),
      bodyHash: hash("2"),
      bodyByteCount: Buffer.byteLength(marker, "utf8"),
      body: marker,
      comments: [],
    } as const;
    const client = githubPublicationClient(
      {
        async request() {
          throw { status: 404 };
        },
        async graphql<T = unknown>(): Promise<T> {
          throw new Error("unexpected_graphql_call");
        },
      },
      payload,
    );

    await expect(
      client.markStaleOrDelete({
        operation: reviewOperation(),
        canonicalExternalObjectId: "review:7",
        duplicateExternalObjectIds: [],
        compensateCanonical: true,
      }),
    ).resolves.toBe(ReviewPublicationReceiptStatus.Compensated);
  });

  it("keeps GitHub 422 mutations retryable because they can be secondary limits", async () => {
    const marker = "<!-- review-router:summary-422 -->";
    const payload = {
      kind: ReviewV2PublicationPayloadKind.Summary,
      marker,
      markerHash: hash("1"),
      bodyHash: hash("2"),
      bodyByteCount: Buffer.byteLength(marker, "utf8"),
      body: marker,
    } as const;
    const client = githubPublicationClient(
      {
        async request() {
          throw { status: 422 };
        },
        async graphql<T = unknown>(): Promise<T> {
          throw new Error("unexpected_graphql_call");
        },
      },
      payload,
    );

    await expect(
      client.applyOperation({
        operation: operation(),
        capability: capability(),
      }),
    ).rejects.toMatchObject({
      safeCode: "github_mutation_http_422",
      outcome: ReviewV2ScmMutationFailureOutcome.DefinitelyNoEffect,
      retryable: true,
    });
  });

  it.each([
    { line: 2, startLine: 1 },
    { line: 1, startLine: null },
  ])(
    "preserves the OCR publication range $startLine..$line through rendering and the GitHub request",
    async ({ line, startLine }) => {
      const rendered = renderCanonicalReviewPublication(
        {
          coverage: ReviewPublicationProjectionCoverage.Completed,
          renderPolicyVersion:
            CanonicalReviewPublicationRenderPolicyVersion.PreliminaryFindingsV4,
          targetCommitId: hash("9"),
          occurrenceStates: [ReviewPublicationOccurrenceState.New],
          source: {
            summary: {
              marker: "summary-ocr",
              body: "One finding",
              allClear: false,
              occurrenceCounts: {
                new: 1,
                reconfirmed: 0,
                changed: 0,
                carried_unverified: 0,
                resolved: 0,
                uncertain: 0,
                suppressed_by_human: 0,
              },
            },
            check: {
              marker: "check-ocr",
              name: "ReviewRouter",
              title: "Review complete",
              summary: "One finding",
              conclusion: "failure",
            },
            inlineReviewChunks: [
              {
                chunkIndex: 0,
                marker: "inline-ocr",
                comments: [
                  {
                    marker: "finding-ocr",
                    path: "src/a.ts",
                    line,
                    startLine,
                    body: "Verified finding",
                  },
                ],
              },
            ],
            lifecycle: [],
          },
        },
        {
          digestUtf8: hash,
          utf8ByteLength: (value) => Buffer.byteLength(value, "utf8"),
        },
      );
      const created = rendered.inlineReviews[0]!.create;
      const payload = {
        ...created,
        kind: ReviewV2PublicationPayloadKind.PendingReviewCreate,
        body: created.reviewBody,
      } as const;
      const requests: Readonly<Record<string, unknown>>[] = [];
      const client = githubPublicationClient(
        {
          async request(route, parameters = {}) {
            requests.push({ route, ...parameters });
            if (route.startsWith("POST "))
              return {
                data: {
                  id: 7,
                  body: payload.body,
                  commit_id: hash("9"),
                  state: "PENDING",
                  user: { login: "review-router[bot]" },
                  app: { slug: "review-router" },
                },
              };
            return {
              data: payload.comments.map((comment) => ({
                path: comment.path,
                line: comment.line,
                start_line: comment.startLine,
                body: comment.body,
              })),
            };
          },
          async graphql<T = unknown>(): Promise<T> {
            throw new Error("unexpected_graphql_call");
          },
        },
        payload,
      );
      await client.applyOperation({
        operation: reviewOperation(),
        capability: capability(),
      });
      const mutation = requests.find(
        (request) =>
          request.route ===
          "POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews",
      );
      expect(mutation?.comments).toEqual([
        {
          path: "src/a.ts",
          line,
          ...(startLine === null ? {} : { start_line: startLine }),
          side: "RIGHT",
          body: payload.comments[0]!.body,
        },
      ]);
    },
  );

  it("keeps a created review ambiguous when post-mutation observation fails", async () => {
    const marker = "<!-- review-router:review-observation-failure -->";
    const payload = {
      kind: ReviewV2PublicationPayloadKind.PendingReviewCreate,
      marker,
      markerHash: hash("1"),
      bodyHash: hash("2"),
      bodyByteCount: Buffer.byteLength(marker, "utf8"),
      body: marker,
      comments: [],
    } as const;
    const client = githubPublicationClient(
      {
        async request(route) {
          if (route.startsWith("POST ")) {
            return {
              data: {
                id: 7,
                body: marker,
                commit_id: hash("9"),
                state: "PENDING",
                user: { login: "review-router[bot]" },
                app: { slug: "review-router" },
              },
            };
          }
          throw { status: 403 };
        },
        async graphql<T = unknown>(): Promise<T> {
          throw new Error("unexpected_graphql_call");
        },
      },
      payload,
    );

    await expect(
      client.applyOperation({
        operation: reviewOperation(),
        capability: capability(),
      }),
    ).rejects.toMatchObject({
      safeCode: "github_review_post_mutation_observation_http_403",
      outcome: ReviewV2ScmMutationFailureOutcome.EffectMayExist,
      retryable: true,
    });
  });

  it("rejects reserved check creation while ordinary managed checks still work", async () => {
    const routes: string[] = [];
    const ordinary = {
      kind: ReviewV2PublicationPayloadKind.ManagedCheck,
      marker: "ordinary-marker",
      markerHash: hash("1"),
      bodyHash: hash("2"),
      bodyByteCount: 15,
      name: "ReviewRouter",
      title: "Review complete",
      summary: "ordinary-marker",
      conclusion: "success",
    } as const;
    const octokit: GitHubInstallationClient = {
      async request(route) {
        routes.push(route);
        return { data: { id: 17 } };
      },
      async graphql<T = unknown>(): Promise<T> {
        throw new Error("unexpected_graphql_call");
      },
    };

    await expect(
      githubPublicationClient(octokit, {
        ...ordinary,
        name: "ReviewRouter / SDK growth authority",
      }).applyOperation({
        operation: {
          ...operation(),
          publicationKind: ReviewPublicationKind.ManagedCheck,
        },
        capability: capability(),
      }),
    ).rejects.toThrow("sdk_growth_check_identity_reserved");
    expect(routes).toEqual([]);

    await expect(
      githubPublicationClient(octokit, ordinary).applyOperation({
        operation: {
          ...operation(),
          publicationKind: ReviewPublicationKind.ManagedCheck,
        },
        capability: capability(),
      }),
    ).resolves.toMatchObject({ externalObjectId: "check-run:17" });
    expect(routes).toEqual(["POST /repos/{owner}/{repo}/check-runs"]);
    const customPolicy = (name: string) => {
      if (name === "ReviewRouter") throw new Error("custom_reservation");
    };
    await expect(
      githubPublicationClient(octokit, ordinary, customPolicy).applyOperation({
        operation: {
          ...operation(),
          publicationKind: ReviewPublicationKind.ManagedCheck,
        },
        capability: capability(),
      }),
    ).rejects.toThrow("custom_reservation");
    expect(routes).toHaveLength(1);
    await expect(
      githubPublicationClient(
        octokit,
        { ...ordinary, name: "ReviewRouter / SDK growth authority" },
        customPolicy,
      ).applyOperation({
        operation: {
          ...operation(),
          publicationKind: ReviewPublicationKind.ManagedCheck,
        },
        capability: capability(),
      }),
    ).resolves.toMatchObject({ externalObjectId: "check-run:17" });
  });

  it("fetches compensation targets and refuses a disguised reserved check id", async () => {
    const routes: string[] = [];
    const payload = {
      kind: ReviewV2PublicationPayloadKind.ManagedCheck,
      marker: "ordinary-marker",
      markerHash: hash("1"),
      bodyHash: hash("2"),
      bodyByteCount: 15,
      name: "ReviewRouter",
      title: "Review complete",
      summary: "ordinary-marker",
      conclusion: "success",
    } as const;
    const client = githubPublicationClient(
      {
        async request(route) {
          routes.push(route);
          return {
            data: {
              id: 17,
              name: "ReviewRouter / SDK growth authority",
            },
          };
        },
        async graphql<T = unknown>(): Promise<T> {
          throw new Error("unexpected_graphql_call");
        },
      },
      payload,
    );

    await expect(
      client.markStaleOrDelete({
        operation: {
          ...operation(),
          publicationKind: ReviewPublicationKind.ManagedCheck,
        },
        canonicalExternalObjectId: "check-run:17",
        duplicateExternalObjectIds: [],
        compensateCanonical: true,
      }),
    ).rejects.toThrow("sdk_growth_check_identity_reserved");
    expect(routes).toEqual([
      "GET /repos/{owner}/{repo}/check-runs/{check_run_id}",
    ]);
  });

  it("still compensates an ordinary fetched check target", async () => {
    const routes: string[] = [];
    const payload = {
      kind: ReviewV2PublicationPayloadKind.ManagedCheck,
      marker: "ordinary-marker",
      markerHash: hash("1"),
      bodyHash: hash("2"),
      bodyByteCount: 15,
      name: "ReviewRouter",
      title: "Review complete",
      summary: "ordinary-marker",
      conclusion: "success",
    } as const;
    const client = githubPublicationClient(
      {
        async request(route) {
          routes.push(route);
          return {
            data: route.startsWith("GET ")
              ? { id: 17, name: "ReviewRouter" }
              : { id: 17 },
          };
        },
        async graphql<T = unknown>(): Promise<T> {
          throw new Error("unexpected_graphql_call");
        },
      },
      payload,
    );

    await expect(
      client.markStaleOrDelete({
        operation: {
          ...operation(),
          publicationKind: ReviewPublicationKind.ManagedCheck,
        },
        canonicalExternalObjectId: "check-run:17",
        duplicateExternalObjectIds: [],
        compensateCanonical: true,
      }),
    ).resolves.toBe(ReviewPublicationReceiptStatus.Compensated);
    expect(routes).toEqual([
      "GET /repos/{owner}/{repo}/check-runs/{check_run_id}",
      "PATCH /repos/{owner}/{repo}/check-runs/{check_run_id}",
    ]);
  });

  it("validates every compensation target before mutating any check", async () => {
    const routes: string[] = [];
    const payload = {
      kind: ReviewV2PublicationPayloadKind.ManagedCheck,
      marker: "ordinary-marker",
      markerHash: hash("1"),
      bodyHash: hash("2"),
      bodyByteCount: 15,
      name: "ReviewRouter",
      title: "Review complete",
      summary: "ordinary-marker",
      conclusion: "success",
    } as const;
    const client = githubPublicationClient(
      {
        async request(route, parameters) {
          routes.push(route);
          const id = parameters?.check_run_id;
          return {
            data: {
              id,
              name:
                id === 18
                  ? "ReviewRouter / SDK growth authority"
                  : "ReviewRouter",
            },
          };
        },
        async graphql<T = unknown>(): Promise<T> {
          throw new Error("unexpected_graphql_call");
        },
      },
      payload,
    );

    await expect(
      client.markStaleOrDelete({
        operation: {
          ...operation(),
          publicationKind: ReviewPublicationKind.ManagedCheck,
        },
        canonicalExternalObjectId: "check-run:17",
        duplicateExternalObjectIds: ["check-run:18"],
        compensateCanonical: true,
      }),
    ).rejects.toThrow("sdk_growth_check_identity_reserved");
    expect(routes).toEqual([
      "GET /repos/{owner}/{repo}/check-runs/{check_run_id}",
      "GET /repos/{owner}/{repo}/check-runs/{check_run_id}",
    ]);
  });

  it("queries managed-check inventory at the operation target commit", async () => {
    const refs: unknown[] = [];
    const payload = {
      kind: ReviewV2PublicationPayloadKind.ManagedCheck,
      marker: "review-router-check-marker",
      markerHash: hash("1"),
      bodyHash: hash("2"),
      bodyByteCount: 26,
      name: "ReviewRouter",
      title: "Review complete",
      summary: "review-router-check-marker",
      conclusion: "success",
    } as const;
    const client = githubPublicationClient(
      {
        async request(route, parameters = {}) {
          expect(route).toBe(
            "GET /repos/{owner}/{repo}/commits/{ref}/check-runs",
          );
          refs.push(parameters.ref);
          return { data: { check_runs: [] } };
        },
        async graphql<T = unknown>(): Promise<T> {
          throw new Error("unexpected_graphql_call");
        },
      },
      payload,
    );
    const targetCommitId = hash("9");

    await expect(
      client.findAllByMarker({
        operation: {
          ...operation(),
          publicationKind: ReviewPublicationKind.ManagedCheck,
          targetCommitId,
        },
        cursor: null,
      }),
    ).resolves.toEqual({ objects: [], nextCursor: null });
    expect(refs).toEqual([targetCommitId]);
  });

  it("posts exactly one native verified-fix reply, reconciles a retry and leaves the thread open", async () => {
    const sha = (value: string) =>
      createHash("sha256").update(value).digest("hex");
    const threadId = "PRRT_native_1";
    const parentId = "PRRC_native_parent";
    const fingerprint = "rrl_0123456789abcdef0123456789abcdef";
    const targetId = `rrt_${sha(`${threadId}\n${parentId}\n${fingerprint}`).slice(0, 16)}`;
    const marker = `reviewrouter:fix-verified:v1:${targetId}`;
    const body = `✅ **ReviewRouter verified this fix** against the reviewed revision.\nThis confirmation is separate from GitHub thread resolution; the thread may remain open.\n\n<!-- ${marker} -->`;
    const payload = {
      kind: ReviewV2PublicationPayloadKind.ThreadReply,
      marker,
      markerHash: sha(marker),
      bodyHash: sha(body),
      bodyByteCount: Buffer.byteLength(body),
      threadId,
      targetId,
      body,
    } as const;
    const nativeReplies: Array<Record<string, unknown>> = [];
    let posts = 0;
    const graphqlQueries: string[] = [];
    const octokit: GitHubInstallationClient = {
      async request(route, params = {}) {
        if (
          route === "GET /repos/{owner}/{repo}/pulls/{pull_number}/comments"
        ) {
          return { data: [...nativeReplies] };
        }
        if (
          route ===
          "POST /repos/{owner}/{repo}/pulls/{pull_number}/comments/{comment_id}/replies"
        ) {
          expect(params.comment_id).toBe(4532358290);
          expect(params.body).toBe(body);
          posts++;
          const reply = {
            id: 4532358291,
            in_reply_to_id: 4532358290,
            body,
            user: { login: "review-router[bot]" },
          };
          nativeReplies.push(reply);
          return { data: reply };
        }
        throw new Error(`unexpected_gitHub_route:${route}`);
      },
      async graphql<T>(query: string): Promise<T> {
        graphqlQueries.push(query);
        if (query.includes("ReviewRouterPublicationThread")) {
          return {
            node: {
              id: threadId,
              isResolved: false,
              pullRequest: {
                number: 42,
                repository: { nameWithOwner: "owner/repo" },
              },
            },
          } as T;
        }
        if (query.includes("ReviewRouterVerifiedReplyParent")) {
          return {
            node: {
              id: threadId,
              comments: {
                nodes: [
                  {
                    id: parentId,
                    databaseId: 4532358290,
                    viewerDidAuthor: false,
                    author: { login: "review-router-ai", __typename: "Bot" },
                    body: `finding\n<!-- reviewrouter:finding:v2:${fingerprint} -->`,
                  },
                ],
              },
            },
          } as T;
        }
        throw new Error("unexpected_query");
      },
    };
    const client = githubPublicationClient(
      octokit,
      payload,
      assertUnreservedCheckIdentity,
      new Set(["review-router-ai[bot]"]),
    );
    const publishingOperation = {
      ...operation(),
      publicationKind: ReviewPublicationKind.ThreadReply,
      effectStrategy:
        ReviewPublicationEffectStrategy.AppendOnlyCanonicalReceipt,
      markerHash: payload.markerHash,
      bodyHash: payload.bodyHash,
    };
    expect(
      await client.findAllByMarker({
        operation: publishingOperation,
        cursor: null,
      }),
    ).toEqual({ objects: [], nextCursor: null });
    const receipt = await client.applyOperation({
      operation: publishingOperation,
      capability: capability(),
    });
    expect(receipt).toMatchObject({
      externalObjectId: "review-comment:4532358291",
      bodyHash: payload.bodyHash,
      effectKind: ReviewPublicationExternalEffectKind.MutationAcknowledged,
    });
    const replay = await client.findAllByMarker({
      operation: publishingOperation,
      cursor: null,
    });
    expect(replay.objects).toHaveLength(1);
    expect(replay.objects[0]).toMatchObject({
      externalObjectId: receipt.externalObjectId,
      bodyHash: receipt.bodyHash,
    });
    expect(posts).toBe(1);
    expect(graphqlQueries.every((query) => !query.includes("mutation "))).toBe(
      true,
    );
    await expect(
      client.markStaleOrDelete({
        operation: publishingOperation,
        canonicalExternalObjectId: receipt.externalObjectId,
        duplicateExternalObjectIds: [],
        compensateCanonical: true,
      }),
    ).resolves.toBe(ReviewPublicationReceiptStatus.StaleVisible);
    expect(nativeReplies).toHaveLength(1);
    nativeReplies[0]!.body = `${body}\n<!-- edited -->`;
    await expect(
      client.findAllByMarker({
        operation: publishingOperation,
        cursor: null,
      }),
    ).rejects.toThrow("github_verified_reply_body_conflict");
    expect(posts).toBe(1);
  });

  it("refuses an unproven parent before writing a verified-fix reply", async () => {
    const sha = (value: string) =>
      createHash("sha256").update(value).digest("hex");
    const fingerprint = "rrl_0123456789abcdef0123456789abcdef";
    const targetId = `rrt_${sha(`thread-1\nforged-parent\n${fingerprint}`).slice(0, 16)}`;
    const marker = `reviewrouter:fix-verified:v1:${targetId}`;
    const body = `Verified fix\n<!-- ${marker} -->`;
    const payload = {
      kind: ReviewV2PublicationPayloadKind.ThreadReply,
      marker,
      markerHash: sha(marker),
      bodyHash: sha(body),
      bodyByteCount: Buffer.byteLength(body),
      body,
      threadId: "thread-1",
      targetId,
    } as const;
    let mutations = 0;
    const client = githubPublicationClient(
      {
        async request() {
          mutations++;
          throw new Error("unexpected_mutation");
        },
        async graphql<T>(query: string): Promise<T> {
          if (query.includes("ReviewRouterPublicationThread")) {
            return {
              node: {
                id: "thread-1",
                isResolved: false,
                pullRequest: {
                  number: 42,
                  repository: { nameWithOwner: "owner/repo" },
                },
              },
            } as T;
          }
          return {
            node: {
              id: "thread-1",
              comments: {
                nodes: [
                  {
                    id: "forged-parent",
                    databaseId: 100,
                    body: `finding\n<!-- reviewrouter:finding:v2:${fingerprint} -->`,
                    viewerDidAuthor: false,
                    author: { login: "untrusted-app", __typename: "Bot" },
                  },
                ],
              },
            },
          } as T;
        },
      },
      payload,
    );
    await expect(
      client.applyOperation({
        operation: {
          ...operation(),
          publicationKind: ReviewPublicationKind.ThreadReply,
        },
        capability: capability(),
      }),
    ).rejects.toMatchObject({
      safeCode: "github_review_reply_parent_provenance_mismatch",
      outcome: "definitely_no_effect",
    });
    expect(mutations).toBe(0);
  });

  it("binds a lifecycle thread to the permitted repository and pull request before mutation", async () => {
    const graphqlCalls: string[] = [];
    const octokit: GitHubInstallationClient = {
      async request() {
        throw new Error("unexpected_request_call");
      },
      async graphql(query) {
        graphqlCalls.push(query);
        return {
          node: {
            id: "thread-1",
            isResolved: false,
            pullRequest: {
              number: 99,
              repository: { nameWithOwner: "owner/repo" },
            },
          },
        } as never;
      },
    };
    const payload = {
      kind: ReviewV2PublicationPayloadKind.ThreadLifecycle,
      marker: "reviewrouter-lifecycle:1:resolved",
      markerHash: hash("1"),
      bodyHash: hash("2"),
      bodyByteCount: 32,
      threadId: "thread-1",
      resolve: true,
    } as const;
    const client = githubPublicationClient(octokit, payload);

    await expect(
      client.applyOperation({
        operation: lifecycleOperation(),
        capability: capability(),
      }),
    ).rejects.toMatchObject({
      safeCode: "github_review_thread_provenance_mismatch",
      outcome: "definitely_no_effect",
    });
    expect(graphqlCalls).toHaveLength(1);
    expect(graphqlCalls[0]).toContain("query ReviewRouterPublicationThread");
  });
});

const capabilityIssuer = "reviewrouter-review-v2-worker";
const githubRepository = {
  githubInstallationId: "1",
  owner: "owner",
  repo: "repo",
} as const;

function pendingReviewClient(
  marker: string,
  comments:
    | Readonly<Record<string, unknown>>
    | readonly Readonly<Record<string, unknown>>[],
): GitHubInstallationClient {
  return {
    async request(route) {
      if (route.endsWith("/reviews")) {
        return {
          data: [
            {
              id: 7,
              body: marker,
              commit_id: hash("9"),
              state: "PENDING",
              user: { login: "review-router[bot]" },
              app: { slug: "review-router" },
            },
          ],
        };
      }
      if (route.endsWith("/comments")) {
        return { data: Array.isArray(comments) ? comments : [comments] };
      }
      throw new Error("unexpected_request_call");
    },
    async graphql<T = unknown>(): Promise<T> {
      throw new Error("unexpected_graphql_call");
    },
  };
}

describe("GitHub App PR description publication", () => {
  const block = renderReviewPrDescription(
    "## Changes\n\nGenerated description",
  );
  const payload: ReviewV2PublicationPayload = {
    kind: ReviewV2PublicationPayloadKind.PrDescription,
    marker: reviewPrDescriptionStartMarker,
    markerHash: createHash("sha256")
      .update(reviewPrDescriptionStartMarker)
      .digest("hex"),
    bodyHash: createHash("sha256").update(block).digest("hex"),
    bodyByteCount: Buffer.byteLength(block),
    body: block,
  };
  const descriptionOperation = () => ({
    ...operation(),
    publicationKind: ReviewPublicationKind.PrDescription,
    markerHash: payload.markerHash,
    bodyHash: payload.bodyHash,
  });

  function fixture(
    input: {
      body?: string;
      secondBody?: string;
      headSha?: string;
      unknownPatch?: boolean;
      readbackBody?: string;
    } = {},
  ) {
    let body = input.body ?? "Author context\r\n";
    let headSha = input.headSha ?? hash("a");
    let reads = 0;
    const writes: Readonly<Record<string, unknown>>[] = [];
    const octokit: GitHubInstallationClient = {
      async request(route, parameters = {}) {
        if (route === "GET /repos/{owner}/{repo}/pulls/{pull_number}") {
          reads += 1;
          if (reads === 2 && input.secondBody !== undefined)
            body = input.secondBody;
          if (reads === 3 && input.readbackBody !== undefined)
            body = input.readbackBody;
          return { data: { body, head: { sha: headSha } } };
        }
        if (route === "PATCH /repos/{owner}/{repo}/pulls/{pull_number}") {
          writes.push(parameters);
          body = parameters.body as string;
          if (input.unknownPatch) throw new Error("socket_timeout");
          return { data: {} };
        }
        throw new Error("unexpected_route");
      },
      async graphql<T>(): Promise<T> {
        throw new Error("unexpected_graphql");
      },
    };
    return {
      client: githubPublicationClient(octokit, payload),
      writes,
      setCurrent(value: { body: string; headSha: string }) {
        body = value.body;
        headSha = value.headSha;
      },
    };
  }

  it("merges the fetched legacy body, preserves author bytes, and is idempotent", async () => {
    const before =
      "  Human context\r\n" +
      renderReviewPrDescription("Old summary") +
      "\nHuman footer  ";
    const fixtureState = fixture({ body: before });
    const applied = await fixtureState.client.applyOperation({
      operation: descriptionOperation(),
      capability: capability(),
    });
    expect(fixtureState.writes).toEqual([
      {
        owner: githubRepository.owner,
        repo: githubRepository.repo,
        pull_number: permit().pullRequestNumber,
        body: "  Human context\r\n" + block + "\nHuman footer  ",
      },
    ]);
    expect(applied.bodyHash).toBe(payload.bodyHash);
    await fixtureState.client.applyOperation({
      operation: descriptionOperation(),
      capability: capability(),
    });
    expect(fixtureState.writes).toHaveLength(1);
  });

  it("uses the same visible-object hash for acknowledgement and unchanged readback", async () => {
    const state = fixture();
    const acknowledged = await state.client.applyOperation({
      operation: descriptionOperation(),
      capability: capability(),
    });
    const read = () =>
      state.client.findAllByMarker({
        operation: descriptionOperation(),
        cursor: null,
      });
    const unchanged = await read();
    expect(unchanged.objects).toMatchObject([
      {
        externalObjectId: acknowledged.externalObjectId,
        markerHash: acknowledged.markerHash,
        bodyHash: acknowledged.bodyHash,
        observedObjectHash: acknowledged.observedObjectHash,
      },
    ]);

    state.setCurrent({
      body: "Changed author context\n\n" + block,
      headSha: hash("a"),
    });
    const changedAuthor = await read();
    expect(changedAuthor.objects[0]?.bodyHash).toBe(acknowledged.bodyHash);
    expect(changedAuthor.objects[0]?.observedObjectHash).not.toBe(
      acknowledged.observedObjectHash,
    );

    state.setCurrent({
      body: String(state.writes[0]?.body),
      headSha: hash("b"),
    });
    const changedHead = await read();
    expect(changedHead.objects[0]?.bodyHash).toBe(acknowledged.bodyHash);
    expect(changedHead.objects[0]?.observedObjectHash).not.toBe(
      acknowledged.observedObjectHash,
    );
    expect(state.writes).toHaveLength(1);
  });

  it.each([
    { headSha: hash("b") },
    { secondBody: "Concurrent author edit" },
    { body: reviewPrDescriptionStartMarker + "malformed" },
  ])(
    "refuses a stale head, concurrent body edit, or ambiguous marker before PATCH: %o",
    async (input) => {
      const fixtureState = fixture(input);
      await expect(
        fixtureState.client.applyOperation({
          operation: descriptionOperation(),
          capability: capability(),
        }),
      ).rejects.toMatchObject({
        outcome: ReviewV2ScmMutationFailureOutcome.DefinitelyNoEffect,
        retryable: false,
      });
      expect(fixtureState.writes).toHaveLength(0);
    },
  );

  it("reconciles a response-lost PATCH by its owned block without repeating the mutation", async () => {
    const fixtureState = fixture({ unknownPatch: true });
    await expect(
      fixtureState.client.applyOperation({
        operation: descriptionOperation(),
        capability: capability(),
      }),
    ).rejects.toMatchObject({
      outcome: ReviewV2ScmMutationFailureOutcome.EffectMayExist,
    });
    const inventory = await fixtureState.client.findAllByMarker({
      operation: descriptionOperation(),
      cursor: null,
    });
    expect(inventory.objects).toEqual([
      expect.objectContaining({ bodyHash: payload.bodyHash }),
    ]);
    expect(fixtureState.writes).toHaveLength(1);
  });

  it("surfaces readback conflicts and never compensates by overwriting the body", async () => {
    const fixtureState = fixture({
      readbackBody: "Concurrent author description",
    });
    await expect(
      fixtureState.client.applyOperation({
        operation: descriptionOperation(),
        capability: capability(),
      }),
    ).rejects.toMatchObject({
      safeCode: "github_pr_description_post_write_conflict",
      outcome: ReviewV2ScmMutationFailureOutcome.EffectMayExist,
      retryable: false,
    });
    await expect(
      fixtureState.client.markStaleOrDelete({
        operation: descriptionOperation(),
        canonicalExternalObjectId: "pull-request-body:1",
        duplicateExternalObjectIds: [],
        compensateCanonical: true,
      }),
    ).resolves.toBe(ReviewPublicationReceiptStatus.StaleVisible);
    expect(fixtureState.writes).toHaveLength(1);
  });
});

function githubRevisionClient(
  headSequence: readonly [string, string],
): GitHubInstallationClient {
  let pointerRead = 0;
  return {
    async request(route) {
      if (route.includes("/compare/")) {
        return { data: { merge_base_commit: { sha: hash("3") } } };
      }
      const headSha = headSequence[pointerRead++];
      return {
        data: { base: { sha: hash("0") }, head: { sha: headSha } },
      };
    },
    async graphql<T = unknown>(): Promise<T> {
      throw new Error("unexpected_graphql_call");
    },
  };
}

function githubPublicationClient(
  octokit: GitHubInstallationClient,
  payload: ReviewV2PublicationPayload,
  assertCheckIdentityAllowed: (
    name: string,
  ) => void = assertUnreservedCheckIdentity,
  trustedParentAuthors?: ReadonlySet<string>,
) {
  return new GitHubReviewV2PublicationClient({
    octokit,
    assertCheckIdentityAllowed,
    repository: githubRepository,
    permit: permit(),
    capability: capability(),
    payloads: {
      async resolve() {
        return payload;
      },
    },
    botLogin: "review-router[bot]",
    trustedParentAuthors,
  });
}

function githubReviewComment(index: number) {
  return {
    path: `src/file-${index}.ts`,
    line: index,
    body: `finding-${index}`,
  };
}

function reviewOperation() {
  return {
    ...operation(),
    publicationKind: ReviewPublicationKind.PendingReviewCreate,
  };
}

function lifecycleOperation() {
  return {
    ...operation(),
    publicationKind: ReviewPublicationKind.ThreadLifecycle,
  };
}

function digest(value: unknown): string {
  return createHash("sha256")
    .update(canonicalJson(value), "utf8")
    .digest("hex");
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function capabilityInput() {
  return {
    permit: permit(),
    operation: operation(),
    capability: capability(),
    claim: claim(),
  };
}

function capabilityBoundary(
  input: {
    readonly activeKeyId?: "key-1" | "key-2";
    readonly oldKeyVerifyUntil?: Date | null;
  } = {},
) {
  const clock = {
    current: new Date("2026-07-23T12:00:01.000Z"),
    now() {
      return new Date(this.current);
    },
  };
  const keyRing = new ConfiguredCapabilityKeyRing({
    activeKeyId: input.activeKeyId ?? "key-1",
    keys: [
      {
        keyId: "key-1",
        secret: new TextEncoder().encode("a".repeat(32)),
        verifyUntil: input.oldKeyVerifyUntil ?? null,
      },
      {
        keyId: "key-2",
        secret: new TextEncoder().encode("b".repeat(32)),
        verifyUntil: null,
      },
    ],
  });
  const codec = new JoseRotatingCapabilityCodec(keyRing, 0);
  return {
    clock,
    codec,
    issuer: new RotatingReviewV2OperationCapabilityIssuer(keyRing, clock),
    verifier: new SignedReviewV2OperationCapabilityVerifier(
      { verify: (request) => codec.verify(request) },
      clock,
    ),
  };
}

function tamperSignature(token: string): string {
  const parts = token.split(".");
  const signature = parts[2];
  if (!signature) throw new Error("test_token_invalid");
  parts[2] = `${signature[0] === "a" ? "b" : "a"}${signature.slice(1)}`;
  return parts.join(".");
}

function credentialProvider(
  provider: ReviewV2ScmProvider,
): ReviewV2ProviderCredentialPort {
  return {
    provider,
    async acquireClient() {
      return { client: fakeClient(), async close() {} };
    },
  };
}

function fakeClient(): ReviewV2ProviderPublicationClientPort {
  return {
    async findAllByMarker() {
      return { objects: [], nextCursor: null };
    },
    async applyOperation() {
      return {
        externalObjectId: "object-1",
        effectKind: ReviewPublicationExternalEffectKind.MutationAcknowledged,
        markerHash: hash("1"),
        bodyHash: hash("2"),
        observedObjectHash: hash("3"),
        observedAt: new Date("2026-07-23T12:00:00.000Z"),
      };
    },
    async markStaleOrDelete() {
      return ReviewPublicationReceiptStatus.Succeeded;
    },
  };
}

const allowingCapabilityVerifier = {
  async verify() {},
};

function signedCapability() {
  return {
    token: "opaque-signed-operation-capability",
    capabilityId: "operation-capability-1",
    signingKeyId: "key-1",
    expiresAt: new Date("2026-07-23T12:30:00.000Z"),
  };
}

function claim() {
  return {
    claimId: "claim-1",
    publicationAttemptId: "publication-1",
    ownerIdHash: hash("f"),
    acquireRequestIdHash: hash("1"),
    requestHash: hash("2"),
    claimCapabilityId: "claim-capability-1",
    capabilitySigningKeyId: "key-1",
    fencingToken: 1n,
    state: ReviewPublicationClaimState.Active,
    acquiredAt: new Date("2026-07-23T12:00:00.000Z"),
    renewedAt: new Date("2026-07-23T12:00:00.000Z"),
    expiresAt: new Date("2026-07-23T12:10:00.000Z"),
    retainUntil: new Date("2026-08-23T12:00:00.000Z"),
  };
}

function permit() {
  return {
    workspaceId: "workspace-1",
    repositoryConnectionId: "repository-1",
    scmRepositoryIdentityId: "identity-1",
    pullRequestNumber: 42,
    executionId: "execution-1",
    generation: 1n,
    authorizationId: "authorization-1",
    producerReleaseId: "release-1",
    reviewedHeadSha: hash("a"),
    reviewRevisionHash: hash("b"),
    projectionHash: hash("c"),
    lifecycleStateHash: hash("d"),
    commandLedgerWatermark: 2n,
    permitEpoch: 3n,
    publicationSafetyDecisionHash: hash("e"),
    publicationNotAfter: new Date("2026-07-23T12:05:00.000Z"),
  };
}

function operation() {
  return {
    publicationAttemptId: "publication-1",
    publicationOperationId: "operation-1",
    publicationKind: ReviewPublicationKind.Summary,
    chunkIndex: 0,
    effectStrategy: ReviewPublicationEffectStrategy.MutableSingleton,
    role: ReviewPublicationOperationRole.Standalone,
    markerHash: hash("1"),
    bodyHash: hash("2"),
    renderPolicyVersion: 1,
    targetCommitId: hash("a"),
    reviewRevisionHash: hash("b"),
    required: true,
    dependsOnOperationId: null,
    reconcileUntil: new Date("2026-07-23T12:30:00.000Z"),
    state: ReviewPublicationOperationState.InFlight,
  };
}

function capability() {
  return {
    capabilityId: "operation-capability-1",
    capabilitySigningKeyId: "key-1",
    publicationAttemptId: "publication-1",
    publicationOperationId: "operation-1",
    operationAttemptId: "operation-attempt-1",
    effectReportId: "effect-report-1",
    claimId: "claim-1",
    claimFencingToken: 1n,
    reviewRevisionHash: hash("b"),
    mutationEpoch: 3n,
    publicationSafetyDecisionHash: hash("e"),
    bodyHash: hash("2"),
    targetCommitId: hash("a"),
    targetExternalObjectId: null,
    effectReportUntil: new Date("2026-07-23T12:30:00.000Z"),
  };
}

function hash(character: string): string {
  return character.repeat(64);
}

function collectKeys(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(collectKeys);
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, child]) => [
    key,
    ...collectKeys(child),
  ]);
}
