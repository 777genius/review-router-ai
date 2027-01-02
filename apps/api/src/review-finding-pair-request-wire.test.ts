import { describe, expect, it } from "vitest";
import fixture from "../../../packages/shared/src/tests/fixtures/review-finding-pair-request-v1.golden.json";
import { buildFindingPairRequestV1 } from "@reviewrouter/shared";
import { prepareReviewRunGatewayResponses } from "./review-run-gateway-relay";

describe("finding pair request gateway normalization", () => {
  it.each(fixture.cases)(
    "preserves server-approved $input.normalization upstream bytes",
    (golden) => {
      const result = buildFindingPairRequestV1(golden.input);
      const output = prepareReviewRunGatewayResponses(
        result.engineWireBytes,
        golden.input.model,
        golden.input.maxOutputTokens,
        golden.input.maxPromptBytes,
        golden.input.maxOutputTokens,
      );
      expect(Buffer.from(output)).toEqual(
        Buffer.from(result.upstreamWireBytes),
      );
    },
  );
});
