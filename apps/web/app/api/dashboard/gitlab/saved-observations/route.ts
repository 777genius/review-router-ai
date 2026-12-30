import type { NextRequest } from "next/server";
import { handleGitLabSavedObservationsPost } from "../../../../../src/features/source-connections/server";
export const dynamic = "force-dynamic";
export async function POST(request: NextRequest) {
  return handleGitLabSavedObservationsPost(request);
}
