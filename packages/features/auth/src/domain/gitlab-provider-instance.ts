export type GitLabIdentityInstanceErrorCode =
  | "gitlab_identity_instance_required"
  | "gitlab_identity_instance_invalid"
  | "gitlab_identity_instance_quarantined"
  | "gitlab_identity_instance_conflict";

/** A refused identity association; this never authorizes legacy-owner adoption. */
export class GitLabIdentityInstanceError extends Error {
  constructor(readonly code: GitLabIdentityInstanceErrorCode) {
    super(code);
    this.name = "GitLabIdentityInstanceError";
  }
}

/** Normalize trusted server configuration, never provider profile or browser data. */
export function normalizeGitLabProviderInstance(value: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new GitLabIdentityInstanceError("gitlab_identity_instance_required");
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new GitLabIdentityInstanceError("gitlab_identity_instance_invalid");
  }
  if (
    (parsed.protocol !== "https:" &&
      !(parsed.protocol === "http:" && parsed.hostname === "localhost")) ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
    throw new GitLabIdentityInstanceError("gitlab_identity_instance_invalid");
  }
  // A configured relative-URL deployment is a distinct instance namespace.
  parsed.pathname = parsed.pathname.replace(/\/+$/, "");
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString().replace(/\/$/, "");
}

export function assertGitLabProviderInstance(
  expected: string,
  stored: string | null | undefined,
): void {
  if (stored == null) {
    throw new GitLabIdentityInstanceError(
      "gitlab_identity_instance_quarantined",
    );
  }
  if (stored !== expected) {
    throw new GitLabIdentityInstanceError("gitlab_identity_instance_conflict");
  }
}
