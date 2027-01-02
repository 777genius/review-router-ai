import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  CanonicalReviewPublicationRenderPolicyVersion,
  ReviewPublicationLifecycleSemantic,
  ReviewPublicationOccurrenceState,
  ReviewPublicationProjectionCoverage,
  ReviewPublicationSummarySemantic,
  currentReviewProjectionPolicyVersion,
  hiddenMarkerReviewProjectionPolicyVersion,
  legacyPartialReviewPublicationSummary,
  partialReviewPublicationSummary,
  publishedSummaryIncomplete,
  resolveReviewPublicationRenderPolicyVersion,
  renderCanonicalReviewPublication,
  renderCanonicalGitLabReviewPublication,
  adaptCanonicalGitLabReviewPublication,
  canonicalReviewPublicationJson,
  type ReviewPublicationRenderingSource,
} from "../index";

describe("published summary verdict", () => {
  const complete =
    "<!-- reviewrouter:review-status:complete -->\nReview complete";
  const incomplete =
    "<!-- reviewrouter:review-status:incomplete -->\nReview incomplete";
  const verdict = (
    coverage: ReviewPublicationProjectionCoverage,
    producerCoverageComplete: boolean,
    sourceSummaryBody: string,
  ) =>
    publishedSummaryIncomplete({
      coverage,
      producerCoverageComplete,
      sourceSummaryBody,
    });

  it("is incomplete exactly when the summary says so", () => {
    const { Completed, Partial } = ReviewPublicationProjectionCoverage;
    expect(verdict(Completed, true, complete)).toBe(false);
    // Unverified previous findings: coverage claim complete, marker incomplete.
    expect(verdict(Completed, true, incomplete)).toBe(true);
    // Unverified native spans: the claim itself is partial.
    expect(verdict(Completed, false, incomplete)).toBe(true);
    // An older producer without a status marker still reports its claim.
    expect(verdict(Completed, false, "Review")).toBe(true);
    // The server's own partial summary.
    expect(verdict(Partial, true, complete)).toBe(true);
  });

  it("reads only the first status marker", () => {
    const quoted = `${complete}\n\`\`\`mermaid\n%% <!-- reviewrouter:review-status:incomplete -->\n\`\`\``;
    expect(
      verdict(ReviewPublicationProjectionCoverage.Completed, true, quoted),
    ).toBe(false);
  });
});

describe("canonical review publication renderer", () => {
  it.each([
    [ReviewPublicationProjectionCoverage.Completed, "Review complete"],
    [ReviewPublicationProjectionCoverage.Completed, ""],
    [
      ReviewPublicationProjectionCoverage.Completed,
      "/merge\n" + "日本語 🚀 é\n".repeat(500),
    ],
    [ReviewPublicationProjectionCoverage.Partial, "Review incomplete"],
  ])(
    "adapts the existing canonical %s result with stable UTF-8 bodies",
    (coverage, summaryBody) => {
      const input = {
        coverage,
        renderPolicyVersion:
          CanonicalReviewPublicationRenderPolicyVersion.HiddenMarkersV3,
        targetCommitId: "a".repeat(40),
        occurrenceStates: [ReviewPublicationOccurrenceState.New],
        source: source({ summaryBody }),
      };
      const rendered = renderCanonicalReviewPublication(input, primitives);
      const adapted = adaptCanonicalGitLabReviewPublication(
        {
          rendered,
          targetCommitId: input.targetCommitId,
          inlineReviewChunks: input.source.inlineReviewChunks,
        },
        primitives,
      );
      expect(adapted).toEqual(
        renderCanonicalGitLabReviewPublication(input, primitives),
      );
      expect(adapted.summary.bodyByteCount).toBe(
        Buffer.byteLength(adapted.summary.body, "utf8"),
      );
      expect(adapted.summary.bodyHash).toBe(hash(adapted.summary.body));
      expect(rendered).toEqual(
        renderCanonicalReviewPublication(input, primitives),
      );
    },
  );

  it("renders each GitLab finding as a separately reconciled, safe discussion", () => {
    const base = source({ summaryBody: "/approve\r\nPlease review" });
    const first = base.inlineReviewChunks[0]!;
    const input = {
      coverage: ReviewPublicationProjectionCoverage.Completed,
      renderPolicyVersion:
        CanonicalReviewPublicationRenderPolicyVersion.HiddenMarkersV3,
      targetCommitId: "a".repeat(40),
      occurrenceStates: [ReviewPublicationOccurrenceState.New],
      source: {
        ...base,
        inlineReviewChunks: [
          {
            ...first,
            comments: [
              {
                ...first.comments[0]!,
                marker: "finding-1",
                body: "/merge\r\nDo not merge",
              },
              {
                ...first.comments[0]!,
                marker: "finding-2",
                line: 9,
                body: "Second",
              },
            ],
          },
        ],
      },
    };
    const result = renderCanonicalGitLabReviewPublication(input, primitives);
    expect(result.summary.body).toContain("\\/approve\n");
    expect(result.summary.bodyHash).toBe(hash(result.summary.body));
    expect(result.inlineReviews.map((entry) => entry.chunkIndex)).toEqual([
      0, 1,
    ]);
    expect(
      result.inlineReviews.every((entry) => entry.delivery === "submitted"),
    ).toBe(true);
    const firstBody = result.inlineReviews[0]!.body;
    expect(firstBody.text).toContain("\\/merge\n");
    expect(firstBody.text).toContain("<!-- finding-1 -->");
    const canonical = canonicalReviewPublicationJson({
      body: firstBody.text,
      commitId: input.targetCommitId,
      line: 7,
      path: "src/index.ts",
      startLine: null,
    });
    expect(firstBody.bodyHash).toBe(hash(canonical));
    expect(firstBody.bodyByteCount).toBe(Buffer.byteLength(canonical));
    expect(result.inlineReviews[1]!.body.markerHash).not.toBe(
      firstBody.markerHash,
    );
    const singleLine = {
      ...input,
      source: {
        ...input.source,
        inlineReviewChunks: [
          {
            ...input.source.inlineReviewChunks[0]!,
            comments: [
              {
                ...input.source.inlineReviewChunks[0]!.comments[0]!,
                startLine: 7,
              },
            ],
          },
        ],
      },
    };
    expect(
      renderCanonicalGitLabReviewPublication(singleLine, primitives)
        .inlineReviews[0]?.body.startLine,
    ).toBeNull();
    expect(renderCanonicalGitLabReviewPublication(input, primitives)).toEqual(
      result,
    );
    const duplicate = {
      ...input,
      source: {
        ...input.source,
        inlineReviewChunks: [
          {
            ...input.source.inlineReviewChunks[0]!,
            comments: [
              input.source.inlineReviewChunks[0]!.comments[0]!,
              input.source.inlineReviewChunks[0]!.comments[0]!,
            ],
          },
        ],
      },
    };
    expect(() =>
      renderCanonicalGitLabReviewPublication(duplicate, primitives),
    ).toThrow("gitlab_publication_marker_invalid");
    expect(
      renderCanonicalGitLabReviewPublication(
        { ...input, coverage: ReviewPublicationProjectionCoverage.Partial },
        primitives,
      ).inlineReviews,
    ).toEqual([]);
  });
  it("renders immutable pre-effect fix candidates without native-closed counts or reopen operations", () => {
    const base = source({
      summaryBody:
        "2 fixes verified. Closure status as of projection: closure planned.",
    });
    const lifecycle: ReviewPublicationRenderingSource["lifecycle"] = [
      "tax-a",
      "tax-b",
    ].map((targetId) => ({
      targetId,
      threadId: `thread-${targetId}`,
      verdict: "resolved",
      mutationEligible: true,
      verification: {
        targetId,
        semanticVerdict: "resolved",
        confirmationState: "fix_confirmed_thread_open",
        severity: "major",
        observationIds: ["observation-1"],
        providerVoteKeys: ["verifier/account"],
        reasonCodes: ["accepted_verification"],
        mutationStatus: "pending",
      },
    }));
    const frozen = Object.freeze({
      ...base,
      check: { ...base.check, summary: base.summary.body },
      lifecycle: Object.freeze(lifecycle),
    });
    const frozenJson = JSON.stringify(frozen);
    const render = () =>
      renderCanonicalReviewPublication(
        {
          coverage: ReviewPublicationProjectionCoverage.Completed,
          renderPolicyVersion: resolveReviewPublicationRenderPolicyVersion(
            "review-projection-policy.v7-lifecycle-verification",
          ),
          targetCommitId: "a".repeat(40),
          occurrenceStates: [ReviewPublicationOccurrenceState.New],
          source: frozen,
        },
        primitives,
      );
    const before = render();
    expect(before.summary.body).toContain("2 fixes verified");
    expect(before.managedCheck?.summary).toContain("2 fixes verified");
    expect(frozen.summary.occurrenceCounts.resolved).toBe(0);
    expect(before.lifecycle.map((entry) => entry.semantic)).toEqual([
      ReviewPublicationLifecycleSemantic.ConfirmReply,
      ReviewPublicationLifecycleSemantic.ConfirmReply,
      ReviewPublicationLifecycleSemantic.Resolve,
      ReviewPublicationLifecycleSemantic.Resolve,
    ]);
    expect(before.lifecycle.map((entry) => entry.chunkIndex)).toEqual([
      0, 1, 2, 3,
    ]);
    expect(before.lifecycle[0]?.body).toContain(
      "ReviewRouter verified this fix",
    );
    expect(JSON.stringify(frozen)).toBe(frozenJson);
    expect(render()).toEqual(before);
    const legacyPlan = renderCanonicalReviewPublication(
      {
        coverage: ReviewPublicationProjectionCoverage.Completed,
        renderPolicyVersion:
          CanonicalReviewPublicationRenderPolicyVersion.LifecycleVerificationV6,
        includeVerifiedFixReplies: false,
        targetCommitId: "a".repeat(40),
        occurrenceStates: [ReviewPublicationOccurrenceState.New],
        source: frozen,
      },
      primitives,
    );
    expect(legacyPlan.lifecycle.map((entry) => entry.semantic)).toEqual([
      ReviewPublicationLifecycleSemantic.Resolve,
      ReviewPublicationLifecycleSemantic.Resolve,
    ]);
    expect(legacyPlan.lifecycle.map((entry) => entry.chunkIndex)).toEqual([
      0, 1,
    ]);
    expect(() =>
      renderCanonicalReviewPublication(
        {
          coverage: ReviewPublicationProjectionCoverage.Completed,
          renderPolicyVersion:
            CanonicalReviewPublicationRenderPolicyVersion.LifecycleVerificationV6,
          targetCommitId: "a".repeat(40),
          occurrenceStates: [ReviewPublicationOccurrenceState.New],
          source: {
            ...frozen,
            lifecycle: [
              {
                ...lifecycle[0]!,
                verdict: "still_valid",
                verification: {
                  ...lifecycle[0]!.verification!,
                  semanticVerdict: "still_valid",
                  confirmationState: "confirmed_open",
                  mutationStatus: "not_eligible",
                },
              },
            ],
          },
        },
        primitives,
      ),
    ).toThrow("publication_verification_mutation_invalid");
    expect(() =>
      renderCanonicalReviewPublication(
        {
          coverage: ReviewPublicationProjectionCoverage.Completed,
          renderPolicyVersion:
            CanonicalReviewPublicationRenderPolicyVersion.LifecycleVerificationV6,
          targetCommitId: "a".repeat(40),
          occurrenceStates: [ReviewPublicationOccurrenceState.New],
          source: {
            ...frozen,
            lifecycle: [
              {
                ...lifecycle[0]!,
                verification: {
                  ...lifecycle[0]!.verification!,
                  observationIds: [],
                },
              },
            ],
          },
        },
        primitives,
      ),
    ).toThrow("publication_verification_semantics_invalid");
  });

  it("publishes one native reply in report-only mode without requesting thread resolution", () => {
    const targetId = "rrt_verified_1";
    const base = source();
    const verified = {
      targetId,
      threadId: "PRRT_target_1",
      verdict: "resolved",
      mutationEligible: false,
      verification: {
        targetId,
        semanticVerdict: "resolved",
        confirmationState: "fix_confirmed_thread_open",
        severity: "major",
        observationIds: ["observation-verified"],
        providerVoteKeys: ["verifier/account"],
        reasonCodes: ["accepted_verification"],
        mutationStatus: "report_only",
      },
    } as const;
    const render = (
      coverage: ReviewPublicationProjectionCoverage,
      lifecycle: ReviewPublicationRenderingSource["lifecycle"] = [verified],
    ) =>
      renderCanonicalReviewPublication(
        {
          coverage,
          renderPolicyVersion:
            CanonicalReviewPublicationRenderPolicyVersion.LifecycleVerificationV6,
          targetCommitId: "a".repeat(40),
          occurrenceStates: [ReviewPublicationOccurrenceState.New],
          source: { ...base, lifecycle },
        },
        primitives,
      );

    const completed = render(ReviewPublicationProjectionCoverage.Completed);
    expect(completed.lifecycle).toHaveLength(1);
    expect(completed.lifecycle[0]).toMatchObject({
      chunkIndex: 0,
      semantic: ReviewPublicationLifecycleSemantic.ConfirmReply,
      threadId: "PRRT_target_1",
      targetId,
      resolve: false,
    });
    expect(completed.lifecycle[0]?.body).toContain(
      "<!-- reviewrouter:fix-verified:v1:rrt_verified_1 -->",
    );
    expect(completed.lifecycle[0]?.body).not.toContain("thread resolved");
    const gitlab = renderCanonicalGitLabReviewPublication(
      {
        coverage: ReviewPublicationProjectionCoverage.Completed,
        renderPolicyVersion:
          CanonicalReviewPublicationRenderPolicyVersion.LifecycleVerificationV6,
        targetCommitId: "a".repeat(40),
        occurrenceStates: [ReviewPublicationOccurrenceState.New],
        source: { ...base, lifecycle: [verified] },
      },
      primitives,
    ).lifecycle[0]!;
    expect(gitlab.body).toContain("GitLab discussion resolution");
    expect(gitlab.body).not.toContain("GitHub");
    expect(gitlab.bodyHash).toBe(hash(gitlab.body));
    expect(gitlab.bodyByteCount).toBe(Buffer.byteLength(gitlab.body));
    expect(gitlab.markerHash).toBe(completed.lifecycle[0]?.markerHash);
    expect(render(ReviewPublicationProjectionCoverage.Completed)).toEqual(
      completed,
    );
    expect(
      render(ReviewPublicationProjectionCoverage.Partial).lifecycle,
    ).toEqual([]);
    expect(
      render(ReviewPublicationProjectionCoverage.Completed, [
        {
          ...verified,
          verdict: "uncertain",
          verification: {
            ...verified.verification,
            semanticVerdict: "uncertain",
            confirmationState: "unverified",
            mutationStatus: "not_eligible",
            observationIds: [],
            providerVoteKeys: [],
          },
        },
      ]).lifecycle,
    ).toEqual([]);
  });

  it("accepts the comparison policy without changing stored v5 partial bytes", () => {
    const version = resolveReviewPublicationRenderPolicyVersion(
      "review-projection-policy.v6-comparison",
    );
    const rendered = renderCanonicalReviewPublication(
      {
        coverage: ReviewPublicationProjectionCoverage.Partial,
        renderPolicyVersion: version,
        targetCommitId: "a".repeat(40),
        occurrenceStates: [ReviewPublicationOccurrenceState.New],
        source: source({
          summaryBody:
            "## Review incomplete - 0 findings\n\nFull agent-readable context remains here.",
        }),
      },
      primitives,
    );
    expect(rendered.summary.body).toContain("**Review incomplete.**");
    expect(rendered.summary.body).toContain(
      "Full agent-readable context remains here.",
    );
    expect(rendered.summary.body).not.toContain("### Partial review details");
    expect(rendered.summary.body).not.toContain("ReviewRouter");
    expect(rendered.summary.body).toContain("<!-- summary -->");
    expect(rendered.managedCheck).toBeNull();
    expect(rendered.inlineReviews).toEqual([]);
    expect(rendered.lifecycle).toEqual([]);
  });

  it("renders one conservative summary for partial coverage", () => {
    const rendered = renderCanonicalReviewPublication(
      {
        coverage: ReviewPublicationProjectionCoverage.Partial,
        renderPolicyVersion:
          CanonicalReviewPublicationRenderPolicyVersion.ClearPartialV2,
        targetCommitId: "a".repeat(40),
        occurrenceStates: [ReviewPublicationOccurrenceState.New],
        source: source(),
      },
      primitives,
    );
    const expectedBody = `${partialReviewPublicationSummary}\n\n<!-- summary -->`;

    expect(rendered).toMatchObject({
      summary: {
        marker: "<!-- summary -->",
        body: expectedBody,
        markerHash: hash("<!-- summary -->"),
        bodyHash: hash(expectedBody),
        semantic: ReviewPublicationSummarySemantic.PartialCoverage,
      },
      managedCheck: null,
      inlineReviews: [],
      lifecycle: [],
    });
  });

  it("preserves legacy canonical bytes for an existing render policy", () => {
    const rendered = renderCanonicalReviewPublication(
      {
        coverage: ReviewPublicationProjectionCoverage.Partial,
        renderPolicyVersion:
          CanonicalReviewPublicationRenderPolicyVersion.LegacyV1,
        targetCommitId: "a".repeat(40),
        occurrenceStates: [ReviewPublicationOccurrenceState.New],
        source: source(),
      },
      primitives,
    );

    expect(rendered.summary.body).toBe(
      `${legacyPartialReviewPublicationSummary}\n\n<!-- summary -->`,
    );
  });

  it("preserves v4 partial canonical bytes after introducing v5", () => {
    const rendered = renderCanonicalReviewPublication(
      {
        coverage: ReviewPublicationProjectionCoverage.Partial,
        renderPolicyVersion: resolveReviewPublicationRenderPolicyVersion(
          hiddenMarkerReviewProjectionPolicyVersion,
        ),
        targetCommitId: "a".repeat(40),
        occurrenceStates: [ReviewPublicationOccurrenceState.New],
        source: source(),
      },
      primitives,
    );

    expect(rendered.summary.body).toBe(
      `${partialReviewPublicationSummary}\n\n<!-- summary -->`,
    );
  });

  it("preserves preliminary findings in the current partial summary", () => {
    const rendered = renderCanonicalReviewPublication(
      {
        coverage: ReviewPublicationProjectionCoverage.Partial,
        renderPolicyVersion: resolveReviewPublicationRenderPolicyVersion(
          currentReviewProjectionPolicyVersion,
        ),
        targetCommitId: "a".repeat(40),
        occurrenceStates: occurrenceStates(
          [ReviewPublicationOccurrenceState.New, 1],
          [ReviewPublicationOccurrenceState.Reconfirmed, 1],
          [ReviewPublicationOccurrenceState.Changed, 1],
          [ReviewPublicationOccurrenceState.CarriedUnverified, 2],
          [ReviewPublicationOccurrenceState.Resolved, 3],
          [ReviewPublicationOccurrenceState.Uncertain, 4],
          [ReviewPublicationOccurrenceState.SuppressedByHuman, 5],
        ),
        source: source({
          summaryBody:
            "Review complete\n\n## Review incomplete - 99 preliminary findings preserved ⚠️\n\nAll-clear. No issues found.\n\n- P1: authorization is inverted",
          occurrenceCounts: {
            new: 1,
            reconfirmed: 1,
            changed: 1,
            carried_unverified: 2,
            resolved: 3,
            uncertain: 4,
            suppressed_by_human: 5,
          },
        }),
      },
      primitives,
    );

    expect(rendered.summary.body).toContain(
      "## Review incomplete - 3 preliminary findings preserved ⚠️",
    );
    expect(rendered.summary.body).toContain("### Preliminary findings");
    expect(rendered.summary.body).toContain("- P1: authorization is inverted");
    expect(rendered.summary.body).toContain("not an all-clear");
    expect(rendered.summary.body).not.toContain("All-clear.");
    expect(rendered.summary.body).not.toMatch(/^Review complete/im);
    expect(rendered.summary.body).not.toMatch(/^##\s+Review complete/im);
    expect(
      rendered.summary.body.match(/^## Review incomplete\b/gm),
    ).toHaveLength(1);
    expect(rendered.summary.body).not.toContain("99 preliminary");
    expect(rendered).toMatchObject({
      managedCheck: null,
      inlineReviews: [],
      lifecycle: [],
    });
  });

  it("states when partial coverage preserved no findings", () => {
    const rendered = renderCanonicalReviewPublication(
      {
        coverage: ReviewPublicationProjectionCoverage.Partial,
        renderPolicyVersion: resolveReviewPublicationRenderPolicyVersion(
          currentReviewProjectionPolicyVersion,
        ),
        targetCommitId: "a".repeat(40),
        occurrenceStates: occurrenceStates(
          [ReviewPublicationOccurrenceState.CarriedUnverified, 2],
          [ReviewPublicationOccurrenceState.Resolved, 1],
          [ReviewPublicationOccurrenceState.Uncertain, 1],
        ),
        source: source({
          summaryBody:
            "### Coverage not completed\n\n- dependency context unavailable",
          occurrenceCounts: {
            new: 0,
            reconfirmed: 0,
            changed: 0,
            carried_unverified: 2,
            resolved: 1,
            uncertain: 1,
            suppressed_by_human: 0,
          },
        }),
      },
      primitives,
    );

    expect(rendered.summary.body).toContain(
      "## Review incomplete - 0 preliminary findings preserved ⚠️",
    );
    expect(rendered.summary.body).toContain(
      "No preliminary findings were preserved.",
    );
    expect(rendered.summary.body).not.toContain("### Preliminary findings");
    expect(rendered.summary.body).toContain("### Partial review details");
    expect(rendered.summary.body).toContain("dependency context unavailable");
  });

  it("rejects partial finding totals that exceed safe integer precision", () => {
    expect(() =>
      renderCanonicalReviewPublication(
        {
          coverage: ReviewPublicationProjectionCoverage.Partial,
          renderPolicyVersion: resolveReviewPublicationRenderPolicyVersion(
            currentReviewProjectionPolicyVersion,
          ),
          targetCommitId: "a".repeat(40),
          occurrenceStates: [],
          source: source({
            occurrenceCounts: {
              new: Number.MAX_SAFE_INTEGER,
              reconfirmed: 1,
              changed: 0,
              carried_unverified: 0,
              resolved: 0,
              uncertain: 0,
              suppressed_by_human: 0,
            },
          }),
        },
        primitives,
      ),
    ).toThrow("publication_occurrence_counts_invalid");
  });

  it("rejects v5 counts that are not bound to canonical occurrences", () => {
    expect(() =>
      renderCanonicalReviewPublication(
        {
          coverage: ReviewPublicationProjectionCoverage.Partial,
          renderPolicyVersion: resolveReviewPublicationRenderPolicyVersion(
            currentReviewProjectionPolicyVersion,
          ),
          targetCommitId: "a".repeat(40),
          occurrenceStates: [],
          source: source(),
        },
        primitives,
      ),
    ).toThrow("publication_occurrence_counts_mismatch");
  });

  it("renders planning facts and execution payloads from the same canonical bytes", () => {
    const rendered = renderCanonicalReviewPublication(
      {
        coverage: ReviewPublicationProjectionCoverage.Completed,
        renderPolicyVersion:
          CanonicalReviewPublicationRenderPolicyVersion.ClearPartialV2,
        targetCommitId: "a".repeat(40),
        occurrenceStates: [ReviewPublicationOccurrenceState.New],
        source: source(),
      },
      primitives,
    );
    const createBody =
      '{"body":"<!-- inline -->","comments":[{"body":"Finding\\n\\n<!-- finding -->","line":7,"path":"src/index.ts","startLine":null}],"commitId":"' +
      "a".repeat(40) +
      '"}';

    expect(rendered.summary.semantic).toBe(
      ReviewPublicationSummarySemantic.Findings,
    );
    expect(rendered.managedCheck?.body).toBe(
      '{"conclusion":"failure","name":"ReviewRouter","summary":"One finding\\n\\n<!-- check -->","title":"Review complete"}',
    );
    expect(rendered.inlineReviews[0]?.create).toMatchObject({
      body: createBody,
      bodyHash: hash(createBody),
      comments: [{ startLine: null }],
    });
    expect(rendered.lifecycle).toHaveLength(1);
    expect(rendered.lifecycle[0]).toMatchObject({
      chunkIndex: 0,
      semantic: ReviewPublicationLifecycleSemantic.Resolve,
      threadId: "THREAD_1",
      resolve: true,
    });
  });

  it("hides raw ReviewRouter markers in current GitHub-visible bodies", () => {
    const rendered = renderCanonicalReviewPublication(
      {
        coverage: ReviewPublicationProjectionCoverage.Completed,
        renderPolicyVersion: resolveReviewPublicationRenderPolicyVersion(
          currentReviewProjectionPolicyVersion,
        ),
        targetCommitId: "a".repeat(40),
        occurrenceStates: [ReviewPublicationOccurrenceState.New],
        source: source({
          summaryMarker: "reviewrouter:summary:v2:abc123",
          checkMarker: "reviewrouter:check:v2:abc123",
          inlineMarker: "reviewrouter:inline:v2:abc123",
          findingMarker: "reviewrouter:finding:v2:abc123",
        }),
      },
      primitives,
    );

    expect(rendered.summary.body).toBe(
      "One finding\n\n<!-- reviewrouter:summary:v2:abc123 -->",
    );
    expect(rendered.managedCheck?.summary).toBe(
      "One finding\n\n<!-- reviewrouter:check:v2:abc123 -->",
    );
    expect(rendered.inlineReviews[0]?.create.reviewBody).toBe(
      "<!-- reviewrouter:inline:v2:abc123 -->",
    );
    expect(rendered.inlineReviews[0]?.submit.reviewBody).toBe(
      "<!-- reviewrouter:inline:v2:abc123:submitted -->",
    );
    expect(rendered.inlineReviews[0]?.create.comments[0]?.body).toBe(
      "Finding\n\n<!-- reviewrouter:finding:v2:abc123 -->",
    );
  });

  it("normalizes pre-existing raw markers in current GitHub-visible bodies", () => {
    const rawSource = source({
      summaryMarker: "reviewrouter:summary:v2:abc123",
      checkMarker: "reviewrouter:check:v2:abc123",
      inlineMarker: "reviewrouter:inline:v2:abc123",
      findingMarker: "reviewrouter:finding:v2:abc123",
    });
    const rendered = renderCanonicalReviewPublication(
      {
        coverage: ReviewPublicationProjectionCoverage.Completed,
        renderPolicyVersion: resolveReviewPublicationRenderPolicyVersion(
          currentReviewProjectionPolicyVersion,
        ),
        targetCommitId: "a".repeat(40),
        occurrenceStates: [ReviewPublicationOccurrenceState.New],
        source: {
          ...rawSource,
          summary: {
            ...rawSource.summary,
            body: "One finding\n\nreviewrouter:summary:v2:abc123",
          },
          check: {
            ...rawSource.check,
            summary: "One finding\n\nreviewrouter:check:v2:abc123",
          },
          inlineReviewChunks: [
            {
              ...rawSource.inlineReviewChunks[0]!,
              comments: [
                {
                  ...rawSource.inlineReviewChunks[0]!.comments[0]!,
                  body: "Finding\n\nreviewrouter:finding:v2:abc123",
                },
              ],
            },
          ],
        },
      },
      primitives,
    );

    expect(rendered.summary.body).toBe(
      "One finding\n\n<!-- reviewrouter:summary:v2:abc123 -->",
    );
    expect(rendered.managedCheck?.summary).toBe(
      "One finding\n\n<!-- reviewrouter:check:v2:abc123 -->",
    );
    expect(rendered.inlineReviews[0]?.create.comments[0]?.body).toBe(
      "Finding\n\n<!-- reviewrouter:finding:v2:abc123 -->",
    );
  });

  it("rejects an oversized canonical payload before planning or execution", () => {
    const oversized = source();
    expect(() =>
      renderCanonicalReviewPublication(
        {
          coverage: ReviewPublicationProjectionCoverage.Completed,
          renderPolicyVersion:
            CanonicalReviewPublicationRenderPolicyVersion.ClearPartialV2,
          targetCommitId: "a".repeat(40),
          occurrenceStates: [ReviewPublicationOccurrenceState.New],
          source: {
            ...oversized,
            summary: { ...oversized.summary, marker: "x".repeat(4_097) },
          },
        },
        primitives,
      ),
    ).toThrow("publication_marker_invalid");
  });
});

function source(
  overrides: {
    readonly summaryMarker?: string;
    readonly checkMarker?: string;
    readonly inlineMarker?: string;
    readonly findingMarker?: string;
    readonly summaryBody?: string;
    readonly occurrenceCounts?: ReviewPublicationRenderingSource["summary"]["occurrenceCounts"];
  } = {},
): ReviewPublicationRenderingSource {
  return {
    summary: {
      marker: overrides.summaryMarker ?? "<!-- summary -->",
      body: overrides.summaryBody ?? "One finding",
      allClear: false,
      occurrenceCounts: overrides.occurrenceCounts ?? {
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
      marker: overrides.checkMarker ?? "<!-- check -->",
      name: "ReviewRouter",
      title: "Review complete",
      summary: "One finding",
      conclusion: "failure",
    },
    inlineReviewChunks: [
      {
        chunkIndex: 0,
        marker: overrides.inlineMarker ?? "<!-- inline -->",
        comments: [
          {
            marker: overrides.findingMarker ?? "<!-- finding -->",
            path: "src/index.ts",
            line: 7,
            body: "Finding",
          },
        ],
      },
    ],
    lifecycle: [
      {
        targetId: "finding-1",
        threadId: "THREAD_1",
        verdict: "resolved",
        mutationEligible: true,
      },
      {
        targetId: "finding-2",
        threadId: "THREAD_2",
        verdict: "uncertain",
        mutationEligible: true,
      },
    ],
  };
}

function hash(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

const primitives = {
  digestUtf8: hash,
  utf8ByteLength: (value: string) => Buffer.byteLength(value, "utf8"),
};

function occurrenceStates(
  ...entries: readonly (readonly [ReviewPublicationOccurrenceState, number])[]
): ReviewPublicationOccurrenceState[] {
  return entries.flatMap(([state, count]) => Array(count).fill(state));
}
