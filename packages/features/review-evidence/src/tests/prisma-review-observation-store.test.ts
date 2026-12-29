import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { ReviewObservationAcceptPersistenceStatus } from "../application/ports/review-observation-ports";
import {
  ReviewObservationQualityFlag,
  ReviewProviderKind,
} from "../domain/review-evidence-primitives";
import { PrismaReviewObservationStore } from "../infrastructure/prisma/prisma-review-observation-store";
import { observation, payload } from "./fixtures";

describe("Prisma review observation store", () => {
  it("returns a successful insert with every supported quality flag", async () => {
    const qualityFlags = [
      ReviewObservationQualityFlag.ModelFallback,
      ReviewObservationQualityFlag.LowConfidence,
      ReviewObservationQualityFlag.ProviderWarning,
      ReviewObservationQualityFlag.ContextInspectionIncomplete,
      ReviewObservationQualityFlag.ReviewMainIncomplete,
      ReviewObservationQualityFlag.ReviewRoundIncomplete,
      ReviewObservationQualityFlag.ReviewPhaseIncomplete,
      ReviewObservationQualityFlag.ContextAttestationUnavailable,
      ReviewObservationQualityFlag.CrossRevisionReuseDisabled,
      ReviewObservationQualityFlag.UnverifiedNativeSpan,
      ReviewObservationQualityFlag.InvestigationVerifiedClean,
    ] as const;
    let row: unknown = null;
    const create = vi.fn(async ({ data }: { data: unknown }) => {
      row = data;
      return data;
    });
    const findUnique = vi.fn(async () => row);
    const store = new PrismaReviewObservationStore({
      reviewEvidenceObservation: { create, findUnique },
    } as unknown as PrismaClient);
    const candidate = observation({ qualityFlags });

    await expect(store.acceptObservation(candidate)).resolves.toMatchObject({
      status: ReviewObservationAcceptPersistenceStatus.Accepted,
      observation: { qualityFlags: candidate.qualityFlags },
    });
    expect(create).toHaveBeenCalledOnce();
    await expect(
      store.findById(candidate.observationId),
    ).resolves.toMatchObject({
      qualityFlags: candidate.qualityFlags,
    });
  });

  it.each([
    ReviewObservationQualityFlag.ReviewMainIncomplete,
    ReviewObservationQualityFlag.ReviewRoundIncomplete,
    ReviewObservationQualityFlag.ReviewPhaseIncomplete,
  ])("rejects persisted cause %s without incomplete context", async (cause) => {
    const candidate = observation({
      qualityFlags: [
        ReviewObservationQualityFlag.ContextInspectionIncomplete,
        cause,
      ],
    });
    let row: Record<string, unknown> | null = null;
    const store = new PrismaReviewObservationStore({
      reviewEvidenceObservation: {
        create: async ({ data }: { data: Record<string, unknown> }) => {
          row = data;
          return data;
        },
        findUnique: async () => ({ ...row, qualityFlagsJson: [cause] }),
      },
    } as unknown as PrismaClient);
    await store.acceptObservation(candidate);
    await expect(store.findById(candidate.observationId)).rejects.toThrow(
      "review_evidence_incomplete_cause_requires_context_flag",
    );
  });

  it.each(["unknown", "unsupported_quality_flag", "toString"])(
    "rejects unsupported persisted quality flag %s",
    async (flag) => {
      const create = vi.fn(
        async ({ data }: { data: Record<string, unknown> }) => ({
          ...data,
          qualityFlagsJson: [flag],
        }),
      );
      const store = new PrismaReviewObservationStore({
        reviewEvidenceObservation: { create },
      } as unknown as PrismaClient);

      await expect(store.acceptObservation(observation())).rejects.toThrow(
        `review_observation_quality_flag_invalid:${flag}`,
      );
    },
  );

  it("round-trips the optional target hint and leaves historical JSON untouched", async () => {
    let row: Record<string, unknown> | null = null;
    const store = new PrismaReviewObservationStore({
      reviewEvidenceObservation: {
        create: async ({ data }: { data: Record<string, unknown> }) => {
          row = data;
          return data;
        },
        findUnique: async () => row,
      },
    } as unknown as PrismaClient);
    const original = payload();
    const withHint = observation({
      payload: payload({
        normalizedFindings: [
          {
            ...original.normalizedFindings[0]!,
            relatedTargetId: "rrt_0123456789abcdef",
          },
        ],
      }),
    });
    await store.acceptObservation(withHint);
    expect(row).toMatchObject({
      payloadJson: {
        normalizedFindings: [{ relatedTargetId: "rrt_0123456789abcdef" }],
      },
    });
    expect(
      (await store.findById(withHint.observationId))?.payload
        .normalizedFindings[0]?.relatedTargetId,
    ).toBe("rrt_0123456789abcdef");
    await store.acceptObservation(observation());
    const old = await store.findById("observation-1");
    expect(
      Object.hasOwn(old!.payload.normalizedFindings[0]!, "relatedTargetId"),
    ).toBe(false);
  });

  it("round-trips ocr through ReviewProviderKindV2 without touching legacy rows", async () => {
    let row: Record<string, unknown> | null = null;
    const create = vi.fn(
      async ({ data }: { data: Record<string, unknown> }) => {
        row = data;
        return data;
      },
    );
    const findUnique = vi.fn(async () => row);
    const store = new PrismaReviewObservationStore({
      reviewEvidenceObservation: { create, findUnique },
    } as unknown as PrismaClient);

    await expect(
      store.acceptObservation(
        observation({ providerKind: ReviewProviderKind.Ocr }),
      ),
    ).resolves.toMatchObject({
      status: ReviewObservationAcceptPersistenceStatus.Accepted,
      observation: { providerKind: ReviewProviderKind.Ocr },
    });
    // Domain ocr persists as the real additive ReviewProviderKindV2 value.
    expect(row).toMatchObject({ providerKind: "ocr" });
    await expect(store.findById("observation-1")).resolves.toMatchObject({
      providerKind: ReviewProviderKind.Ocr,
    });

    // Historical codex rows keep reading back as before.
    row = { ...row!, providerKind: "codex" };
    await expect(store.findById("observation-1")).resolves.toMatchObject({
      providerKind: ReviewProviderKind.Codex,
    });
    row = { ...row!, providerKind: "ocr" };
    await expect(store.findById("observation-1")).resolves.toMatchObject({
      providerKind: ReviewProviderKind.Ocr,
    });
  });
});
