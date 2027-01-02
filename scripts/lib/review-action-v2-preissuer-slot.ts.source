// Historical R01-predecessor contract; generated from this compact slot source.
import * as current from "./review-action-v2.js";
export * from "./review-action-v2.js";

export const reviewActionV2PublishedSchemaDigest =
  "77dfaced1824c1006b441425d0ccef34e1cb432f143bb4718f9201b6041b27a3" as const;
export const reviewActionV2CanonicalizerDigest =
  "3f68cd3ea68cf51af086464d3af5072cd8cf1fe8c632ed9ddc1be9e9395f1400" as const;

const newFields = new Set<string>();
export const reviewActionV2Operations = current.reviewActionV2Operations.filter((operation) => operation.operationId !== "review_related_target_context_issue_v1" && operation.operationId !== "review_related_target_evidence_readback_v1").map((operation) => ({
  ...operation,
  requestFields: operation.requestFields.filter((field) => !newFields.has(field.name)),
})) as unknown as typeof current.reviewActionV2Operations;

export const reviewActionV2GoldenFixtures = Object.fromEntries(
  Object.entries(current.reviewActionV2GoldenFixtures).filter(([id]) => id !== "review_related_target_context_issue_v1" && id !== "review_related_target_evidence_readback_v1").map(([id, fixture]) => {
    const request: Record<string, unknown> = {...fixture.request, schemaDigest: reviewActionV2PublishedSchemaDigest};
    for (const field of newFields) delete request[field];
    if (Array.isArray(request.supportedProtocols)) request.supportedProtocols = request.supportedProtocols.map((offer) =>
      offer && typeof offer === "object" && offer.schemaDigest === current.reviewActionV2PublishedSchemaDigest
        ? {...offer, schemaDigest: reviewActionV2PublishedSchemaDigest} : offer);
    return [id, {request, response: {...fixture.response, schemaDigest: reviewActionV2PublishedSchemaDigest}}];
  }),
) as unknown as typeof current.reviewActionV2GoldenFixtures;

export function parseReviewActionV2Request<Operation extends current.ReviewActionV2OperationId>(
  operation: Operation, input: unknown,
): current.ReviewActionV2RequestParseResult<Operation> {
  return current.parseReviewActionV2RequestForContract(operation, input, reviewActionV2Operations, reviewActionV2PublishedSchemaDigest);
}
export function canonicalizeReviewActionV2Request<Operation extends current.ReviewActionV2OperationId>(
  operation: Operation, request: current.ReviewActionV2RequestMap[Operation],
): string {
  return current.canonicalizeReviewActionV2RequestForContract(operation, request, reviewActionV2Operations, reviewActionV2PublishedSchemaDigest);
}
export function createReviewActionV2ErrorResponse(input: Parameters<typeof current.createReviewActionV2ErrorResponse>[0]): current.ReviewActionV2ErrorResponse {
  return {...current.createReviewActionV2ErrorResponse(input), schemaDigest: reviewActionV2PublishedSchemaDigest} as unknown as current.ReviewActionV2ErrorResponse;
}
export function createReviewActionV2ResultResponse<Operation extends current.ReviewActionV2OperationId>(input: {
  readonly operationId: Operation; readonly requestId: string; readonly serverTime: string;
  readonly result: current.ReviewActionV2ResultMap[Operation];
}): current.ReviewActionV2ResultEnvelope<current.ReviewActionV2ResultMap[Operation]> {
  return {...current.createReviewActionV2ResultResponse(input), schemaDigest: reviewActionV2PublishedSchemaDigest} as unknown as current.ReviewActionV2ResultEnvelope<current.ReviewActionV2ResultMap[Operation]>;
}
