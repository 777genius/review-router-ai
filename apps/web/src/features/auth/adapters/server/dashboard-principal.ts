import { scmProviderCapability } from "@reviewrouter/shared/scm";
import type { PrismaClient } from "@prisma/client";
import { headers } from "next/headers";
import {
  assertWorkspaceAdminAllowed,
  listVisibleWorkspaceScope,
  PrismaWorkspaceAccessRepository,
  type AuthenticatedPrincipal,
  type VisibleWorkspaceScope,
} from "@reviewrouter/features-auth";
import type { DashboardRepositoryCapability } from "./dashboard-access-policy";
import { DashboardMutationRefusedError } from "../../../dashboard-mutations/server";
import { getPrisma } from "../../../../platform/database/prisma";
import type { WebAuthSession } from "../../application/composition";
import { webAuth } from "../../application/auth-deployment";
import {
  readDashboardUserByLocalId,
  readDashboardUserBySourceIdentity,
} from "./dashboard-user-source";
import {
  localIdentityMatchesSession,
  readSessionSourceIdentity,
} from "./dashboard-session-identity";

export type DashboardIdentityReadClient = Pick<
  PrismaClient,
  "user" | "userExternalIdentity" | "centralAccountBinding"
>;

export interface DashboardPrincipalRead {
  readonly principal: AuthenticatedPrincipal | null;
  readonly hasSession: boolean;
}

function live(input: WebAuthSession): void {
  if (input.session !== null && !input.authority?.valid())
    throw new Error("dashboard_session_unavailable");
}

function sameCentralSession(
  before: WebAuthSession,
  after: WebAuthSession,
): void {
  live(before);
  live(after);
  const original = before.central?.session;
  const current = after.central?.session;
  if (
    original === undefined ||
    current === undefined ||
    original.userId !== current.userId ||
    original.sessionId !== current.sessionId ||
    original.tokenDigest !== current.tokenDigest ||
    original.bindingId !== current.bindingId ||
    original.bindingRevision !== current.bindingRevision ||
    original.accountRevision !== current.accountRevision ||
    original.securityEpoch !== current.securityEpoch ||
    original.attachmentGeneration !== current.attachmentGeneration ||
    // A renewal between the two reads extends the same session.
    current.expiresAt.getTime() < original.expiresAt.getTime()
  )
    throw new Error("dashboard_session_changed");
}

/** Real session and local owner reads stay request-scoped, including injected SQL. */
export async function readDashboardPrincipal(
  prisma?: DashboardIdentityReadClient,
): Promise<DashboardPrincipalRead> {
  const authenticated = await webAuth.readSession();
  live(authenticated);
  if (authenticated.central !== null) {
    const facts = authenticated.central;
    const user = await readDashboardUserByLocalId(facts.user.userId, prisma);
    if (user === null) throw new Error("dashboard_local_user_unavailable");
    // Metadata/workspace reads cannot extend the original authority or pass a
    // local revocation/binding change that committed during the await.
    const current = await webAuth.readSession();
    sameCentralSession(authenticated, current);
    return {
      hasSession: true,
      principal: {
        userId: facts.user.userId,
        sessionId: facts.session.sessionId,
        nativeIdentity: null,
        centralBinding: {
          bindingId: facts.session.bindingId,
          bindingRevision: facts.session.bindingRevision.toString(),
          accountRevision: facts.session.accountRevision.toString(),
          securityEpoch: facts.session.securityEpoch.toString(),
          attachmentGeneration: facts.session.attachmentGeneration.toString(),
        },
        githubUserId: user.githubUserId,
        githubLogin: user.githubLogin,
        avatarUrl: facts.user.avatarUrl,
      },
    };
  }
  const identity = readSessionSourceIdentity(authenticated.session);
  if (identity === null)
    return { principal: null, hasSession: authenticated.session !== null };
  const user = await readDashboardUserBySourceIdentity(identity, prisma);
  live(authenticated);
  if (user === null || !localIdentityMatchesSession(identity, user))
    return { principal: null, hasSession: authenticated.session !== null };
  // Binding history is irreversible. Native rollback serves never-bound owners
  // only; it cannot restore access after a central denial or closed binding.
  // Keep this read outside the RSC identity cache so later mutation rechecks
  // observe adoption that committed while an earlier permission read waited.
  const centralBinding = await (
    prisma ?? getPrisma()
  ).centralAccountBinding.findFirst({
    where: { userId: user.id },
    select: { id: true },
  });
  live(authenticated);
  if (centralBinding !== null) return { principal: null, hasSession: true };
  return {
    hasSession: true,
    principal: {
      userId: user.id,
      sessionId: authenticated.sessionId,
      nativeIdentity: {
        provider: identity.sourceProvider,
        instance: null,
        externalUserId: identity.externalUserId,
        login: identity.sourceLogin,
        avatarUrl: identity.sourceAvatarUrl,
      },
      centralBinding: null,
      githubUserId: user.githubUserId,
      githubLogin: user.githubLogin,
      avatarUrl: identity.sourceAvatarUrl,
    },
  };
}

export function sameLocalPrincipal(
  original: AuthenticatedPrincipal,
  current: AuthenticatedPrincipal,
): boolean {
  return (
    original.userId === current.userId &&
    original.sessionId === current.sessionId &&
    original.nativeIdentity?.provider === current.nativeIdentity?.provider &&
    original.nativeIdentity?.instance === current.nativeIdentity?.instance &&
    original.nativeIdentity?.externalUserId ===
      current.nativeIdentity?.externalUserId &&
    original.centralBinding?.bindingId === current.centralBinding?.bindingId &&
    original.centralBinding?.bindingRevision ===
      current.centralBinding?.bindingRevision &&
    original.centralBinding?.accountRevision ===
      current.centralBinding?.accountRevision &&
    original.centralBinding?.securityEpoch ===
      current.centralBinding?.securityEpoch &&
    original.centralBinding?.attachmentGeneration ===
      current.centralBinding?.attachmentGeneration
  );
}

type DashboardActorBase = {
  readonly userId: string;
  readonly githubUserId: string | null;
  readonly githubLogin: string | null;
  readonly actor: string;
  readonly accessSource?: DashboardMutationAccessSource;
};

export type DashboardMutationActor = DashboardActorBase &
  (
    | {
        readonly sourceProvider: "github" | "gitlab";
        readonly externalUserId: string;
        readonly sourceLogin: string;
        readonly localPrincipal?: AuthenticatedPrincipal;
      }
    | {
        readonly sourceProvider: null;
        readonly externalUserId: null;
        readonly sourceLogin: null;
        readonly localPrincipal: AuthenticatedPrincipal;
      }
  );
export type DashboardWorkspaceAdminActor = DashboardMutationActor;
export type DashboardGitHubMutationActor = DashboardMutationActor & {
  readonly githubUserId: string;
  readonly githubLogin: string;
};
export type DashboardMutationAccessSource =
  | { readonly source: "workspace_admin" }
  | {
      readonly source: "repo_manager";
      readonly scmProvider?: "github" | "gitlab";
      readonly gitlabGrant?: Readonly<{ id: string; revision: number }>;
      readonly capability: DashboardRepositoryCapability;
      readonly permission: string | null;
      readonly roleName: string | null;
    };
export type DashboardMutationStatus = {
  readonly enabled: boolean;
  readonly signedIn: boolean;
  readonly sourceProvider: "github" | "gitlab" | null;
  readonly externalUserId: string | null;
  readonly sourceLogin: string | null;
  readonly sourceAvatarUrl: string | null;
  readonly githubUserId: string | null;
  readonly githubLogin: string | null;
  readonly githubAvatarUrl: string | null;
  readonly reason: "ready" | "disabled" | "signed_out" | "auth_misconfigured";
};
export type DashboardWorkspaceScope =
  | { readonly kind: "none"; readonly reason: "signed_out" }
  | VisibleWorkspaceScope;

/** Existing deployment mutation permission, independent of auth selection. */
export function dashboardMutationsEnabled(): boolean {
  return process.env.REVIEW_ROUTER_ENABLE_DASHBOARD_MUTATIONS === "1";
}

function actorFor(principal: AuthenticatedPrincipal): DashboardMutationActor {
  const metadata = {
    userId: principal.userId,
    githubUserId: principal.githubUserId,
    githubLogin: principal.githubLogin,
    localPrincipal: principal,
  };
  const source = principal.nativeIdentity;
  if (source !== null)
    return {
      ...metadata,
      sourceProvider: source.provider,
      externalUserId: source.externalUserId,
      sourceLogin: source.login,
      actor: `user:${source.provider}:${source.login}`,
    };
  if (principal.centralBinding === null)
    throw new Error("dashboard_principal_invalid");
  return {
    ...metadata,
    sourceProvider: null,
    externalUserId: null,
    sourceLogin: null,
    actor: `user:${principal.userId}`,
  };
}

export function dashboardLocalAdminGithubLogins(
  actor: Pick<DashboardMutationActor, "sourceProvider">,
): readonly string[] {
  if (actor.sourceProvider !== "github") return [];
  return (process.env.REVIEW_ROUTER_LOCAL_ADMIN_GITHUB_LOGINS ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

/** Central authority is re-read after waits; a previous cached snapshot is insufficient. */
export async function assertDashboardActorCurrent(
  actor: DashboardMutationActor,
  prisma?: DashboardIdentityReadClient,
): Promise<void> {
  // Native actors retain the existing provider/JWT authorization contract.
  // Every real actor carries the original selected principal. Native re-reads
  // retain the request-cached signed JWT deadline through permission waits.
  const original = actor.localPrincipal;
  if (original === undefined) throw new Error("dashboard_session_changed");
  const current = await readDashboardPrincipal(prisma);
  if (
    current.principal === null ||
    !sameLocalPrincipal(original, current.principal)
  )
    throw new Error("dashboard_session_changed");
}

/**
 * Display name of a signed-in principal: its sign-in source login, else the
 * local owner's GitHub login (an Identity session carries none), else a
 * neutral label, which an Identity owner without GitHub keeps.
 */
function displayLogin(principal: AuthenticatedPrincipal): string {
  return (
    principal.nativeIdentity?.login ?? principal.githubLogin ?? "Your account"
  );
}

export async function getDashboardMutationStatus(): Promise<DashboardMutationStatus> {
  const configured = webAuth.environment().configured;
  const { principal } = configured
    ? await readDashboardPrincipal()
    : { principal: null };
  const enabled = configured && dashboardMutationsEnabled();
  const source = principal?.nativeIdentity;
  return {
    enabled: enabled && principal !== null,
    signedIn: principal !== null,
    sourceProvider: source?.provider ?? null,
    externalUserId: source?.externalUserId ?? null,
    sourceLogin: principal === null ? null : displayLogin(principal),
    sourceAvatarUrl: principal?.avatarUrl ?? null,
    githubUserId: principal?.githubUserId ?? null,
    githubLogin: principal?.githubLogin ?? null,
    githubAvatarUrl:
      source &&
      scmProviderCapability(source.provider, "githubInstallationSecrets")
        ? source.avatarUrl
        : null,
    reason: !configured
      ? "auth_misconfigured"
      : !enabled
        ? "disabled"
        : principal === null
          ? "signed_out"
          : "ready",
  };
}

export async function getDashboardSignedInActor(options?: {
  readonly readOnly?: boolean;
  readonly prisma?: DashboardIdentityReadClient;
}): Promise<DashboardMutationActor | null> {
  if (
    !webAuth.environment().configured ||
    (!options?.readOnly && !dashboardMutationsEnabled())
  )
    return null;
  const { principal } = await readDashboardPrincipal(options?.prisma);
  return principal === null ? null : actorFor(principal);
}

export async function readDashboardMutationActor(): Promise<DashboardMutationActor> {
  if (!webAuth.environment().configured)
    throw new Error("dashboard_auth_misconfigured");
  if (!dashboardMutationsEnabled())
    throw new DashboardMutationRefusedError("dashboard_mutations_disabled");
  const { principal, hasSession } = await readDashboardPrincipal();
  if (principal !== null) return actorFor(principal);
  if (hasSession) throw new Error("dashboard_mutation_requires_sign_in");
  throw new DashboardMutationRefusedError(
    "dashboard_mutation_requires_sign_in",
  );
}

export function asDashboardGitHubActor(
  actor: DashboardMutationActor | null,
): DashboardGitHubMutationActor | null {
  if (!actor?.githubUserId || !actor.githubLogin) return null;
  return {
    ...actor,
    githubUserId: actor.githubUserId,
    githubLogin: actor.githubLogin,
  };
}

export async function assertDashboardWorkspaceAdminAllowed(
  workspaceId: string,
  prisma?: DashboardIdentityReadClient & Pick<PrismaClient, "workspaceMember">,
): Promise<DashboardWorkspaceAdminActor> {
  if (!webAuth.environment().configured)
    throw new Error("dashboard_auth_misconfigured");
  const { principal } = await readDashboardPrincipal(prisma);
  if (principal === null) throw new Error("dashboard_admin_requires_sign_in");
  const actor = actorFor(principal);
  await assertWorkspaceAdminAllowed(
    {
      workspaceId,
      userId: actor.userId,
      githubUserId: actor.githubUserId ?? "",
      githubLogin: actor.githubLogin ?? "",
      localAdminGithubLogins: dashboardLocalAdminGithubLogins(actor),
    },
    {
      workspaceAccess: new PrismaWorkspaceAccessRepository(
        prisma ?? getPrisma(),
      ),
    },
  );
  await assertDashboardActorCurrent(actor, prisma);
  return actor;
}

export async function getDashboardWorkspaceScope(): Promise<DashboardWorkspaceScope> {
  if (!webAuth.environment().configured)
    return { kind: "none", reason: "signed_out" };
  const { principal } = await readDashboardPrincipal();
  if (principal === null) return { kind: "none", reason: "signed_out" };
  const actor = actorFor(principal);
  const result = await listVisibleWorkspaceScope(
    {
      userId: actor.userId,
      githubUserId: actor.githubUserId ?? "",
      githubLogin: actor.githubLogin ?? "",
      localAdminGithubLogins: dashboardLocalAdminGithubLogins(actor),
    },
    { workspaceAccess: new PrismaWorkspaceAccessRepository(getPrisma()) },
  );
  await assertDashboardActorCurrent(actor);
  return result;
}

/**
 * The sign-in page for the page that called a server action, or `/dashboard`.
 * Only a same-origin path of the configured origin is kept; the sign-in page
 * validates the destination again.
 */
export function dashboardSignInPath(
  referer: string | null,
  origin: string | undefined,
): string {
  let callbackUrl = "/dashboard";
  if (referer !== null && origin !== undefined) {
    try {
      const url = new URL(referer);
      if (
        url.origin === new URL(origin).origin &&
        url.username === "" &&
        url.password === "" &&
        !url.pathname.startsWith("//") &&
        !url.pathname.startsWith("/auth/") &&
        !url.pathname.startsWith("/api/")
      ) {
        callbackUrl = url.pathname + url.search;
      }
    } catch {
      // A missing or foreign page keeps the dashboard destination.
    }
  }
  return "/auth/signin?" + new URLSearchParams({ callbackUrl }).toString();
}

/**
 * True only when the session was read and there is none. A live session
 * without a usable principal (an unavailable owner, a native session of a
 * bound owner) is not signed out: sending it to sign-in would loop.
 */
export async function dashboardHasNoSession(): Promise<boolean> {
  if (!webAuth.environment().configured) return false;
  try {
    return (await webAuth.readSession()).session === null;
  } catch {
    // An unreadable session never redirects; keep only a closed diagnostic.
    process.stderr.write('{"webDashboardSession":"read-failure"}\n');
    return false;
  }
}

/**
 * Where a server action sends a browser whose session has ended, or `null`
 * while a session exists or cannot be read. The short Identity session ends
 * while a page stays open; reporting that as a permission change leaves the
 * page stuck, while the sign-in page returns through Identity without a click.
 * A disabled dashboard never redirects.
 */
export async function dashboardSignInRedirectWhenSignedOut(): Promise<
  string | null
> {
  if (!dashboardMutationsEnabled() || !(await dashboardHasNoSession()))
    return null;
  return dashboardSignInPath(
    (await headers()).get("referer"),
    process.env.NEXTAUTH_URL,
  );
}
