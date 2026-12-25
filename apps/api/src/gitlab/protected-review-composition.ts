import { gitLabDotCom } from "@reviewrouter/shared/scm";
import { getTokenEncryptionStatus } from "@reviewrouter/features-auth";
import type { PrismaClient } from "@reviewrouter/platform-db";
import { PrismaGitLabProtectedReviewDispatch } from "./prisma-gitlab-protected-review-dispatch";
import { PrismaGitLabProtectedPublisherCredentialReader } from "./prisma-gitlab-protected-publisher-credential";

/** Opt in only once database roles, dispatcher and runtime are deployed. */
export function createGitLabProtectedReviewStores(input: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly prisma?: PrismaClient | undefined;
  readonly exchangeConfigured: boolean;
}) {
  const enabled = input.env.REVIEW_ROUTER_GITLAB_PROTECTED_REVIEW_ENABLED;
  if (enabled === undefined || enabled === "false") return undefined;
  if (enabled !== "true")
    throw new Error("gitlab_protected_review_config_invalid");
  const env = input.env;
  if (
    !input.prisma ||
    !input.exchangeConfigured ||
    !getTokenEncryptionStatus(env).configured ||
    (env.REVIEW_ROUTER_GITLAB_OIDC_ISSUER &&
      env.REVIEW_ROUTER_GITLAB_OIDC_ISSUER !== "https://gitlab.com") ||
    (env.REVIEW_ROUTER_GITLAB_OIDC_JWKS_URL &&
      env.REVIEW_ROUTER_GITLAB_OIDC_JWKS_URL !==
        "https://gitlab.com/oauth/discovery/keys") ||
    (env.REVIEW_ROUTER_GITLAB_API_BASE_URL &&
      env.REVIEW_ROUTER_GITLAB_API_BASE_URL !== gitLabDotCom().apiUrl)
  )
    throw new Error("gitlab_protected_review_config_invalid");
  return {
    protectedDispatches: new PrismaGitLabProtectedReviewDispatch(
      input.prisma,
      env,
    ),
    protectedPublisherCredentials:
      new PrismaGitLabProtectedPublisherCredentialReader(input.prisma, env),
  };
}
