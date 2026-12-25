import {
  createGuardedFetch,
  createGuardedHttpsAgent,
  createPublicAddressPolicy,
  findSafeOutboundError,
} from "@reviewrouter/platform-safe-outbound";
import { gitLabInstance, type GitLabInstance } from "@reviewrouter/shared/scm";
import { z } from "zod";
import {
  GitLabInstanceError,
  parseUserGitLabBaseUrl,
} from "../../domain/gitlab-instance-registry";

const discoverySchema = z.object({ issuer: z.string() });

/**
 * The deny list when user instances are enabled, otherwise `null`. Without our
 * own deny list the feature stays off.
 */
export function readGitLabInstanceDeniedCidrs(
  env: Readonly<Record<string, string | undefined>>,
): readonly string[] | null {
  const denied = (env.REVIEW_ROUTER_GITLAB_INSTANCES_DENIED_CIDRS ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return env.REVIEW_ROUTER_GITLAB_INSTANCES_ENABLED === "1" && denied.length > 0
    ? denied
    : null;
}

/** Every request to a user's instance goes through this fetch. */
export function createUserGitLabFetch(input: {
  readonly deniedCidrs: readonly string[];
}): typeof fetch {
  return createGuardedFetch({
    isAddressAllowed: createPublicAddressPolicy(input),
  });
}

/** The same rules for the OAuth client, which speaks `node:https`. */
export function createUserGitLabAgent(input: {
  readonly deniedCidrs: readonly string[];
}): ReturnType<typeof createGuardedHttpsAgent> {
  return createGuardedHttpsAgent({
    isAddressAllowed: createPublicAddressPolicy(input),
  });
}

/**
 * Turns a canonical base URL into a `GitLabInstance` after the instance proves
 * it answers there: its ID token issuer must equal the URL, which also stops an
 * alias host from becoming a second instance.
 */
export async function resolveUserGitLabInstance(
  input: string,
  fetchImpl: typeof fetch,
): Promise<GitLabInstance> {
  const instance = gitLabInstance(parseUserGitLabBaseUrl(input), fetchImpl);
  let issuer: string;
  try {
    const response = await instance.fetch(
      `${instance.baseUrl}/.well-known/openid-configuration`,
      { headers: { Accept: "application/json" } },
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw new GitLabInstanceError("gitlab_instance_not_gitlab");
    }
    issuer = discoverySchema.parse(await response.json()).issuer;
  } catch (error) {
    throw toInstanceError(error);
  }
  if (issuer !== instance.baseUrl)
    throw new GitLabInstanceError("gitlab_issuer_unsupported");
  return instance;
}

function toInstanceError(error: unknown): GitLabInstanceError {
  if (error instanceof GitLabInstanceError) return error;
  const outbound = findSafeOutboundError(error);
  if (outbound?.code === "tls_invalid")
    return new GitLabInstanceError("gitlab_instance_tls_invalid");
  if (outbound?.code === "redirect_refused")
    return new GitLabInstanceError(
      "gitlab_instance_redirect",
      canonicalOrUndefined(outbound.redirectOrigin),
    );
  if (error instanceof SyntaxError || error instanceof z.ZodError)
    return new GitLabInstanceError("gitlab_instance_not_gitlab");
  return new GitLabInstanceError("gitlab_instance_unreachable");
}

function canonicalOrUndefined(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    return parseUserGitLabBaseUrl(value);
  } catch {
    return undefined;
  }
}
