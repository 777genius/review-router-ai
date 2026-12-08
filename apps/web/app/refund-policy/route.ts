import { servePublicReviewDocument } from "../../src/features/site-identity/server";

export const runtime = "nodejs";

export async function GET(): Promise<Response> {
  return servePublicReviewDocument("refund-policy");
}
