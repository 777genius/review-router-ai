import { headers } from "next/headers";
import { NextRequest } from "next/server";
import { gitLabInstanceId } from "@reviewrouter/features-gitlab-integration";
import { gitLabDotComBaseUrl } from "@reviewrouter/shared/scm";
import {
  createGitLabInstanceProjectContext,
  dotComProjectContext,
} from "./gitlab-project-context";

/** Reuse the consent session reader for server actions, including native JWTs.
 * The request origin carries no authority; the selected grant fixes the host.
 */
export async function createGitLabMutationContext(sourceBaseUrl: string) {
  const request = new NextRequest("https://reviewrouter.invalid/", {
    headers: new Headers(await headers()),
  });
  return sourceBaseUrl === gitLabDotComBaseUrl
    ? dotComProjectContext(request)
    : createGitLabInstanceProjectContext(request, {
        params: Promise.resolve({
          instanceId: gitLabInstanceId(sourceBaseUrl),
        }),
      });
}
