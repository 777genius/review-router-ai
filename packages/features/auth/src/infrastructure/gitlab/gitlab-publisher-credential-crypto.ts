import { decryptServerToken, encryptServerToken } from "../github/token-crypto";

type Environment = Readonly<Record<string, string | undefined>>;
export type GitLabPublisherCredentialIdentity = Readonly<{
  provisioningId: string;
  projectId: string;
  accountId: string;
  tokenId: string;
  expiresAt: Date;
}>;

/** Bind the encrypted token to its exact provider and provisioning identities. */
export function encryptGitLabPublisherCredential(
  identity: GitLabPublisherCredentialIdentity,
  token: string,
  env?: Environment,
): string {
  validateIdentity(identity);
  if (!token || token !== token.trim() || token.length > 16_384)
    throw new Error("gitlab_publisher_credential_invalid");
  return encryptServerToken(
    JSON.stringify({
      version: 1,
      provisioningId: identity.provisioningId,
      projectId: identity.projectId,
      accountId: identity.accountId,
      tokenId: identity.tokenId,
      expiresAt: identity.expiresAt.toISOString(),
      token,
    }),
    env,
  );
}

export function decryptGitLabPublisherCredential(
  identity: GitLabPublisherCredentialIdentity,
  ciphertext: string,
  env?: Environment,
): string {
  validateIdentity(identity);
  try {
    const value: unknown = JSON.parse(decryptServerToken(ciphertext, env));
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error();
    const entry = value as Record<string, unknown>;
    if (
      entry.version !== 1 ||
      entry.provisioningId !== identity.provisioningId ||
      entry.projectId !== identity.projectId ||
      entry.accountId !== identity.accountId ||
      entry.tokenId !== identity.tokenId ||
      entry.expiresAt !== identity.expiresAt.toISOString() ||
      typeof entry.token !== "string" ||
      !entry.token ||
      entry.token !== entry.token.trim() ||
      entry.token.length > 16_384
    )
      throw new Error();
    return entry.token;
  } catch {
    throw new Error("gitlab_publisher_credential_invalid");
  }
}

function validateIdentity(identity: GitLabPublisherCredentialIdentity): void {
  if (
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(
      identity.provisioningId,
    ) ||
    ![identity.projectId, identity.accountId, identity.tokenId].every(
      (id) =>
        /^[1-9][0-9]{0,15}$/u.test(id) && Number.isSafeInteger(Number(id)),
    ) ||
    !(identity.expiresAt instanceof Date) ||
    !Number.isFinite(identity.expiresAt.getTime())
  )
    throw new Error("gitlab_publisher_credential_invalid");
}
