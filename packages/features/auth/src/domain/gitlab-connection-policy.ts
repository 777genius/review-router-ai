import {
  GitLabConnectionFailure,
  type GitLabConnectionConfiguration,
  type GitLabConnectionGrant,
  type GitLabConnectionPurpose,
  type GitLabResumeContext,
} from "./gitlab-connection";
import { normalizeGitLabProviderInstance } from "./gitlab-provider-instance";

export function validateGitLabConfiguration(
  configuration: GitLabConnectionConfiguration,
): void {
  let instance: string;
  let callback: URL;
  try {
    instance = normalizeGitLabProviderInstance(configuration.providerInstance);
    callback = new URL(configuration.callbackUrl);
  } catch {
    throw new GitLabConnectionFailure("connection-unavailable");
  }
  if (
    instance !== configuration.providerInstance ||
    instance.length > 2048 ||
    !configuration.clientId ||
    configuration.clientId.length > 256 ||
    /\s/u.test(configuration.clientId) ||
    callback.pathname !== "/api/connections/gitlab/callback" ||
    callback.username ||
    callback.password ||
    callback.search ||
    callback.hash ||
    (callback.protocol !== "https:" &&
      !(
        callback.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(callback.hostname)
      ))
  )
    throw new GitLabConnectionFailure("connection-unavailable");
}

export function gitLabResume(
  value: unknown,
  configuration: GitLabConnectionConfiguration,
  purpose: GitLabConnectionPurpose,
): GitLabResumeContext {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    !("workspaceId" in value) ||
    !("sourceUrl" in value) ||
    !("projectIds" in value) ||
    Object.keys(value).sort().join(",") !== "projectIds,sourceUrl,workspaceId"
  )
    throw new GitLabConnectionFailure("intent-unavailable");
  const { workspaceId, sourceUrl, projectIds } = value;
  if (
    (workspaceId !== null &&
      (typeof workspaceId !== "string" ||
        !/^[A-Za-z0-9_-]{1,128}$/u.test(workspaceId))) ||
    (sourceUrl !== null &&
      (typeof sourceUrl !== "string" || sourceUrl.length > 2048)) ||
    !Array.isArray(projectIds) ||
    projectIds.length > 100 ||
    projectIds.some(
      (id: unknown) =>
        typeof id !== "string" || !/^[1-9][0-9]{0,18}$/u.test(id),
    ) ||
    new Set(projectIds).size !== projectIds.length
  )
    throw new GitLabConnectionFailure("intent-unavailable");
  if (sourceUrl !== null) {
    const instance = new URL(configuration.providerInstance);
    let source: URL;
    try {
      source = new URL(sourceUrl);
    } catch {
      throw new GitLabConnectionFailure("instance-conflict");
    }
    const prefix = instance.pathname.replace(/\/$/u, "") + "/";
    if (
      source.origin !== instance.origin ||
      !source.pathname.startsWith(prefix) ||
      source.username ||
      source.password ||
      source.search ||
      source.hash
    )
      throw new GitLabConnectionFailure("instance-conflict");
  }
  if (
    (workspaceId === null && (sourceUrl !== null || projectIds.length !== 0)) ||
    (purpose === "setup" &&
      (workspaceId === null || sourceUrl === null || projectIds.length === 0))
  )
    throw new GitLabConnectionFailure("intent-unavailable");
  const checked: string[] = [];
  const candidates: readonly unknown[] = projectIds;
  for (const id of candidates) {
    if (typeof id !== "string")
      throw new GitLabConnectionFailure("intent-unavailable");
    checked.push(id);
  }
  return { workspaceId, sourceUrl, projectIds: checked.sort() };
}

export function validateGitLabGrant(
  grant: GitLabConnectionGrant,
  purpose: GitLabConnectionPurpose,
): void {
  const scope = purpose === "inventory" ? "read_api" : "api";
  if (
    !/^[1-9][0-9]{0,18}$/u.test(grant.nativeUserId) ||
    !grant.login ||
    grant.login.length > 256 ||
    /[\r\n]/u.test(grant.login) ||
    grant.scopes.length !== 1 ||
    grant.scopes[0] !== scope ||
    !/^[\x21-\x7e]{1,16384}$/u.test(grant.accessToken) ||
    (grant.refreshToken !== null &&
      !/^[\x21-\x7e]{1,16384}$/u.test(grant.refreshToken)) ||
    !Number.isSafeInteger(grant.accessTokenExpiresAt.getTime()) ||
    grant.accessTokenExpiresAt.getTime() <= Date.now()
  )
    throw new GitLabConnectionFailure("provider-invalid");
}
