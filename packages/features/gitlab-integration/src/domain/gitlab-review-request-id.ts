// Existing review ingress IDs use a delivery hash; retry IDs use a UUID.
// Standalone UUIDs remain valid for explicitly qualified dispatches.
export const gitLabReviewRequestIdPattern =
  /^(?:review-request-[a-f0-9]{64}|(?:review-request-)?[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/u;
