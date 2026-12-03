import { reviewBannerResponse } from "../../../src/features/repository/application/review-banner/v2.svg/banner";

export const runtime = "nodejs";

export function GET(request: Request): Response {
  return reviewBannerResponse(request);
}
