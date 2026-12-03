import { servePublicReviewDocument } from "../../src/features/site-identity/application/public-review-response";

export const runtime = "nodejs";

export async function GET(): Promise<Response> {
  return servePublicReviewDocument("refund-policy");
}
