/**
 * One GitLab installation. Its normalized base URL is the instance key; no
 * other module builds a GitLab URL on its own.
 */
export type GitLabInstance = {
  readonly baseUrl: string;
  readonly apiUrl: string;
  /** Host part of the `ci_config_ref_uri` claim and policy reference. */
  readonly ciHost: string;
  /** Guarded for instances chosen by users. */
  readonly fetch: typeof fetch;
};

export const gitLabDotComBaseUrl = "https://gitlab.com";

/** Tag of a user's own runner. It is written into CI YAML, so only these
 * characters are allowed. Also valid as an HTML input pattern. */
export const gitLabRunnerTagPattern = "[A-Za-z0-9][A-Za-z0-9._\\-]{0,63}";

export function gitLabInstance(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): GitLabInstance {
  const url = new URL(baseUrl);
  if (
    (url.protocol !== "https:" && url.hostname !== "localhost") ||
    url.username !== "" ||
    url.password !== ""
  )
    throw new Error("gitlab_base_url_invalid");
  return {
    baseUrl: url.origin,
    apiUrl: `${url.origin}/api/v4`,
    ciHost: url.host,
    fetch: fetchImpl,
  };
}

/** The built-in instance. */
export function gitLabDotCom(fetchImpl: typeof fetch = fetch): GitLabInstance {
  return gitLabInstance(gitLabDotComBaseUrl, fetchImpl);
}

/**
 * The operator's `REVIEW_ROUTER_GITLAB_API_BASE_URL`, taken as configured
 * (path prefix and scheme included). Never use it for a user's input.
 */
export function gitLabInstanceFromOperatorApiUrl(
  apiUrl: string,
  fetchImpl: typeof fetch = fetch,
): GitLabInstance {
  const trimmed = apiUrl.replace(/\/+$/u, "");
  return {
    baseUrl: trimmed.replace(/\/api\/v4$/u, ""),
    apiUrl: trimmed,
    ciHost: new URL(trimmed).host,
    fetch: fetchImpl,
  };
}
