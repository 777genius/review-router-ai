import type { NextRequest } from "next/server";
import {
  loadHistoryRepositories,
  historyResponse,
} from "../../../../../src/features/review-history/server";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  return historyResponse(() =>
    loadHistoryRepositories(params.get("workspaceId") ?? "", params),
  );
}
