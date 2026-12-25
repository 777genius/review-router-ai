import {
  handleGitLabAccountInstallPost,
  handleGitLabAccountSelectedProjectGet,
} from "../../../../../src/features/source-connections/server";

export const GET = handleGitLabAccountSelectedProjectGet;
export const POST = handleGitLabAccountInstallPost;
