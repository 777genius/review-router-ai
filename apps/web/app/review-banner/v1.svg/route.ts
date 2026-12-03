import { reviewBannerResponse } from "../../../src/features/repository/server";

export const runtime = "nodejs";

export function GET(request: Request): Response {
  return reviewBannerResponse(request);
}
