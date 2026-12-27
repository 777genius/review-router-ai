import { reviewRiskBannerResponse } from "../../../src/features/repository/server";

export const runtime = "nodejs";

export function GET(request: Request): Response {
  return reviewRiskBannerResponse(request);
}
