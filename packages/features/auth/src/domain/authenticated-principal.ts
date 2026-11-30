/** Native identity reconciliation result; not an authenticated request/session. */
export type NativeIdentityLinkResult = {
  readonly userId: string;
  readonly provider: "github" | "gitlab";
  readonly providerInstance?: string;
  readonly externalUserId: string;
  readonly login: string;
  readonly githubUserId?: string | null;
  readonly githubLogin?: string | null;
  readonly primaryEmail?: string | null;
  readonly avatarUrl?: string | null;
  readonly sessionId?: string | null;
};

export type WorkspaceActor = {
  readonly userId: string;
  readonly workspaceId: string;
  readonly role: "owner" | "admin" | "member";
};

/** Request-authenticated local identity; SCM metadata never supplies login authority. */
export interface AuthenticatedPrincipal {
  readonly userId: string;
  readonly sessionId: string | null;
  readonly nativeIdentity: {
    readonly provider: "github" | "gitlab";
    readonly instance: string | null;
    readonly externalUserId: string;
    readonly login: string;
    readonly avatarUrl: string | null;
  } | null;
  readonly centralBinding: {
    readonly bindingId: string;
    readonly bindingRevision: string;
    readonly accountRevision: string;
    readonly securityEpoch: string;
    readonly attachmentGeneration: string;
  } | null;
  readonly githubUserId: string | null;
  readonly githubLogin: string | null;
  readonly avatarUrl: string | null;
}
