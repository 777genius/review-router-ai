import { gitLabDotComBaseUrl } from "@reviewrouter/shared/scm";
import { createHash } from "node:crypto";
import {
  parsePublicHttpsUrl,
  SafeOutboundError,
} from "@reviewrouter/platform-safe-outbound";

export type GitLabInstanceErrorCode =
  | "gitlab_instance_url_invalid"
  | "gitlab_instance_is_gitlab_com"
  | "gitlab_instance_unreachable"
  | "gitlab_instance_tls_invalid"
  | "gitlab_instance_redirect"
  | "gitlab_instance_not_gitlab"
  | "gitlab_issuer_unsupported"
  | "gitlab_instance_app_invalid"
  | "gitlab_instance_disabled"
  | "gitlab_instance_limit";

export class GitLabInstanceError extends Error {
  constructor(
    readonly code: GitLabInstanceErrorCode,
    /** The URL to enter instead, only when it is itself a canonical one. */
    readonly canonicalBaseUrl?: string,
  ) {
    super(code);
    this.name = "GitLabInstanceError";
  }
}

/**
 * The instance key: `https`, a lowercase punycode host without a trailing dot,
 * port 443, installed at the domain root. GitLab.com is built in and never
 * registered, so it and its subdomains are refused.
 */
export function parseUserGitLabBaseUrl(input: string): string {
  let url: URL;
  try {
    const raw = new URL(input.trim());
    raw.hostname = raw.hostname.replace(/\.$/u, "");
    url = parsePublicHttpsUrl(raw);
  } catch (error) {
    if (error instanceof SafeOutboundError || error instanceof TypeError)
      throw new GitLabInstanceError("gitlab_instance_url_invalid");
    throw error;
  }
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "")
    throw new GitLabInstanceError("gitlab_instance_url_invalid");
  // Stored origins are constrained to DNS names.
  if (!/^[a-z0-9.-]+$/u.test(url.hostname))
    throw new GitLabInstanceError("gitlab_instance_url_invalid");
  if (url.hostname === "gitlab.com" || url.hostname.endsWith(".gitlab.com"))
    throw new GitLabInstanceError("gitlab_instance_is_gitlab_com");
  return url.origin;
}

/** Derived from the URL, so the redirect URI is known before anything is saved. */
export function gitLabInstanceId(baseUrl: string): string {
  return createHash("sha256")
    .update(baseUrl, "utf8")
    .digest("hex")
    .slice(0, 32);
}

/**
 * The instance id that webhook URLs, secrets and receipts carry. GitLab.com
 * keeps its original formats, so it has none.
 */
export function gitLabWebhookInstanceId(baseUrl: string): string | undefined {
  return baseUrl === gitLabDotComBaseUrl
    ? undefined
    : gitLabInstanceId(baseUrl);
}

/** Project ids repeat across instances, so queue keys name the instance. */
export function gitLabProjectAggregateId(
  baseUrl: string,
  projectId: string,
): string {
  return baseUrl === gitLabDotComBaseUrl
    ? `gitlab-project:${projectId}`
    : `gitlab-project:${baseUrl}:${projectId}`;
}

/** Binds a secret ciphertext to its row, so it cannot be moved to another app. */
export function gitLabInstanceAppSecretBinding(input: {
  readonly instanceId: string;
  readonly ownerUserId: string;
}): string {
  return `gitlab-instance-app:${input.instanceId}:${input.ownerUserId}`;
}

/** One redirect URI per instance, against OAuth mix-up (RFC 9700 4.4). */
export function gitLabInstanceCallbackPath(baseUrl: string): string {
  return `/api/connections/gitlab/callback/i/${gitLabInstanceId(baseUrl)}`;
}

/**
 * The app a user may consent with: their own, else the instance default that an
 * administrator registered. Never another user's app otherwise.
 */
export function selectGitLabInstanceApp<
  App extends {
    readonly ownerUserId: string;
    readonly isInstanceDefault: boolean;
  },
>(apps: readonly App[], userId: string): App | null {
  return (
    apps.find((app) => app.ownerUserId === userId) ??
    apps.find((app) => app.isInstanceDefault) ??
    null
  );
}
