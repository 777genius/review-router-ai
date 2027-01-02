import type { NextRequest } from "next/server";
import { gitLabReviewStatusDependencies } from "../../../../../../../src/composition/source-connections/gitlab-install-route";
import {
  handleGitLabInstanceInstallPost,
  handleGitLabInstanceSelectedProjectGet,
} from "../../../../../../../src/features/source-connections/server";

export const GET = (
  request: NextRequest,
  context: Parameters<typeof handleGitLabInstanceSelectedProjectGet>[1],
) =>
  handleGitLabInstanceSelectedProjectGet(
    request,
    context,
    gitLabReviewStatusDependencies,
  );
export const POST = (
  request: NextRequest,
  context: Parameters<typeof handleGitLabInstanceInstallPost>[1],
) =>
  handleGitLabInstanceInstallPost(
    request,
    context,
    gitLabReviewStatusDependencies,
  );
