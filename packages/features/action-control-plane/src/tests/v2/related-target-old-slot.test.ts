import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import {
  reviewActionV2GoldenFixtures,
  reviewActionV2PublishedSchemaDigest,
  reviewActionV2SchemaSlot,
  reviewActionV2SupportedContracts,
  ReviewActionV2ProtocolErrorCode,
} from "@reviewrouter/protocol-review-action-v2";
import { registerReviewExecutionV2Routes } from "../../v2/interface/index.js";

const historicalSchemas = [
  ...new Set(
    reviewActionV2SupportedContracts()
      .map((contract) => contract.schemaDigest)
      .filter((digest) => digest !== reviewActionV2PublishedSchemaDigest),
  ),
];

describe("related-target issuance against historical schemas", () => {
  it("refuses each recognized old schema without invoking the handler", async () => {
    expect(historicalSchemas.length).toBeGreaterThan(0);
    const app = Fastify();
    let calls = 0;
    await registerReviewExecutionV2Routes(app, {
      readServerTime: async () => new Date("2026-01-01T00:00:00.000Z"),
      createRequestId: () => "generated_request_id",
      issueRelatedTargetContext: {
        capabilityEnabled: true,
        execute: async () => {
          calls += 1;
          throw new Error("unexpected handler call");
        },
      },
    });
    try {
      for (const schemaDigest of historicalSchemas) {
        expect(reviewActionV2SchemaSlot(schemaDigest)).not.toBeNull();
        const response = await app.inject({
          method: "POST",
          url: "/api/action/v2/review-related-target-context/issue",
          payload: {
            ...reviewActionV2GoldenFixtures
              .review_related_target_context_issue_v1.request,
            schemaDigest,
          },
        });
        expect(response.statusCode).toBe(403);
        expect(response.json().error.errorCode).toBe(
          ReviewActionV2ProtocolErrorCode.CapabilityDisabled,
        );
      }
      expect(calls).toBe(0);
    } finally {
      await app.close();
    }
  });
});
