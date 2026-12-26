import type { NextRequest } from "next/server";
import { gitLabReviewStatusDependencies } from "../../../../../src/composition/source-connections/gitlab-install-route";
import {
  handleGitLabAccountInstallPost,
  handleGitLabAccountSelectedProjectGet,
} from "../../../../../src/features/source-connections/server";

export const GET = (request: NextRequest) =>
  handleGitLabAccountSelectedProjectGet(
    request,
    gitLabReviewStatusDependencies,
  );
export const POST = (request: NextRequest) =>
  handleGitLabAccountInstallPost(request, gitLabReviewStatusDependencies);
