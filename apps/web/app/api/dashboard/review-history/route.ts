import type { NextRequest } from "next/server";
import {
  loadHistoryList,
  historyResponse,
} from "../../../../src/features/review-history/server";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  return historyResponse(() =>
    loadHistoryList(params.get("workspaceId") ?? "", params),
  );
}
