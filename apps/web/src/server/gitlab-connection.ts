import { headers } from "next/headers";
import { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { webAuth } from "../auth/auth-deployment";
import {
  GitLabConnectionFailure,
  OpenIdGitLabConnectionOAuth,
  PrismaGitLabConnectionStore,
  requireSameGitLabConnectionActor,
  type GitLabConnectionActor,
  type GitLabConnectionConfiguration,
  type GitLabConnectionDependencies,
} from "@reviewrouter/features-auth/gitlab-connection";
import { normalizeGitLabProviderInstance } from "@reviewrouter/features-auth";
import {
  assertDashboardSignedInMutationActor,
  assertDashboardWorkspaceAdminMutationAllowed,
} from "./dashboard-mutations";
import { assertDashboardActorCurrent } from "./dashboard-principal";
import { resolveReviewRouterPublicWebUrl } from "./codex-seed-script-url";
import { getPrisma } from "./prisma";

export function gitLabProductConfiguration(
  env: NodeJS.ProcessEnv = process.env,
): {
  configuration: GitLabConnectionConfiguration;
  clientSecret: string;
} | null {
  const providerInstance = env.GITLAB_PRODUCT_OAUTH_BASE_URL;
  const clientId = env.GITLAB_PRODUCT_OAUTH_CLIENT_ID;
  const clientSecret = env.GITLAB_PRODUCT_OAUTH_CLIENT_SECRET;
  if (!providerInstance || !clientId || !clientSecret) return null;
  try {
    const normalized = normalizeGitLabProviderInstance(providerInstance);
    const callbackUrl =
      resolveReviewRouterPublicWebUrl(env) + "/api/connections/gitlab/callback";
    if (
      env.NODE_ENV === "production" &&
      (!normalized.startsWith("https://") ||
        !callbackUrl.startsWith("https://"))
    )
      return null;
    return {
      configuration: { providerInstance: normalized, clientId, callbackUrl },
      clientSecret,
    };
  } catch {
    return null;
  }
}

/** Read only the actual selected session; product OAuth never supplies this principal. */
async function readGitLabConnectionActor(
  request: NextRequest,
): Promise<GitLabConnectionActor | null> {
  const actor = await assertDashboardSignedInMutationActor();
  const principal = actor.localPrincipal;
  if (principal === undefined) return null;
  const selected = await webAuth.readSession();
  if (
    selected.sessionId !== principal.sessionId ||
    !selected.authority?.valid()
  )
    return null;
  const valid = () => selected.authority?.valid() === true;
  if (principal.centralBinding !== null) {
    if (principal.sessionId === null) return null;
    const row = await getPrisma().authSession.findUnique({
      where: { id: principal.sessionId },
      select: {
        userId: true,
        bindingId: true,
        expiresAt: true,
        sessionDeadline: true,
        revokedAt: true,
      },
    });
    await assertDashboardActorCurrent(actor);
    if (
      row === null ||
      row.userId !== principal.userId ||
      row.bindingId !== principal.centralBinding.bindingId ||
      row.revokedAt !== null
    )
      return null;
    return {
      userId: principal.userId,
      sessionId: principal.sessionId,
      valid,
      sessionExpiresAt: new Date(
        Math.min(row.expiresAt.getTime(), row.sessionDeadline.getTime()),
      ),
      centralBinding: { ...principal.centralBinding },
      nativeIdentity: null,
    };
  }
  const secret = process.env.AUTH_SECRET;
  if (!secret || principal.nativeIdentity === null) return null;
  const token = await getToken({ req: request, secret });
  await assertDashboardActorCurrent(actor);
  if (
    token === null ||
    typeof token.scmSessionId !== "string" ||
    typeof token.exp !== "number" ||
    !Number.isSafeInteger(token.exp) ||
    !Number.isSafeInteger(token.exp * 1_000) ||
    token.exp * 1_000 <= Date.now() ||
    token.sourceProvider !== principal.nativeIdentity?.provider ||
    token.externalUserId !== principal.nativeIdentity.externalUserId ||
    (principal.nativeIdentity.provider === "gitlab" &&
      token.sourceInstance !== principal.nativeIdentity.instance)
  )
    return null;
  return {
    userId: principal.userId,
    sessionId: token.scmSessionId,
    valid,
    sessionExpiresAt: new Date(token.exp * 1_000),
    centralBinding: null,
    nativeIdentity: { ...principal.nativeIdentity },
  };
}

export function createGitLabConnectionDependencies(
  request: NextRequest,
): GitLabConnectionDependencies & { store: PrismaGitLabConnectionStore } {
  const selected = gitLabProductConfiguration();
  if (selected === null)
    throw new GitLabConnectionFailure("connection-unavailable");
  const store = new PrismaGitLabConnectionStore(
    getPrisma(),
    selected.configuration,
  );
  const principals = { read: () => readGitLabConnectionActor(request) };
  return {
    configuration: selected.configuration,
    principals,
    store,
    oauth: new OpenIdGitLabConnectionOAuth(
      selected.configuration,
      selected.clientSecret,
    ),
    async authorizeResume(actor, resume) {
      if (resume.workspaceId !== null) {
        const current = await assertDashboardWorkspaceAdminMutationAllowed(
          resume.workspaceId,
        );
        if (current.userId !== actor.userId)
          throw new GitLabConnectionFailure("sign-in-required");
      }
      requireSameGitLabConnectionActor(actor, await principals.read());
    },
  };
}

/** RSC uses the real request headers; no injected cookie, principal or alternative handler. */
export async function gitLabConnectionPageDependencies() {
  const request = new NextRequest(resolveReviewRouterPublicWebUrl(), {
    headers: await headers(),
  });
  return createGitLabConnectionDependencies(request);
}
