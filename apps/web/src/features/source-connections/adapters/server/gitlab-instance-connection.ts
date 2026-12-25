import type { NextRequest } from "next/server";
import {
  OpenIdGitLabConnectionOAuth,
  PrismaGitLabConnectionStore,
  readGitLabConsentIntent,
  type GitLabConnectionConfiguration,
  type GitLabConnectionDependencies,
  type GitLabConnectionStatus,
} from "@reviewrouter/features-auth/gitlab-connection";
import {
  createUserGitLabAgent,
  gitLabInstanceId,
} from "@reviewrouter/features-gitlab-integration";
import { getPrisma } from "../../../../platform/database/prisma";
import {
  findGitLabInstanceApp,
  gitLabInstanceCallbackUrl,
  gitLabInstancesConfiguration,
} from "./gitlab-instance-registry";
import { createScmConnectionPrincipals } from "./scm-connection-principals";

const unavailable = () => new Error("gitlab_connection_unavailable");

/** Consent through the app this user may use on their own GitLab. */
export async function createGitLabInstanceConnectionDependencies(
  request: NextRequest,
  input: {
    readonly instanceId: string;
    readonly userId: string;
    readonly appId?: string | null;
  },
): Promise<GitLabConnectionDependencies> {
  const enabled = gitLabInstancesConfiguration(input.userId);
  const secret = process.env.AUTH_SECRET;
  if (enabled === null || !secret?.trim()) throw unavailable();
  const app = await findGitLabInstanceApp(getPrisma(), input);
  if (app === null) throw unavailable();
  const configuration: GitLabConnectionConfiguration = {
    sourceBaseUrl: app.baseUrl,
    clientId: app.clientId,
    callbackUrl: gitLabInstanceCallbackUrl(app.baseUrl),
    instanceAppId: app.appId,
  };
  return {
    configuration,
    store: new PrismaGitLabConnectionStore(getPrisma()),
    oauth: new OpenIdGitLabConnectionOAuth(configuration, app.clientSecret, {
      agent: () => createUserGitLabAgent(enabled),
    }),
    principals: createScmConnectionPrincipals(request, secret),
  };
}

/**
 * The instance and app come from the intent, and the callback path must be the
 * one of that instance: a code issued elsewhere is never sent to it (mix-up).
 */
export async function createGitLabInstanceCallbackDependencies(
  request: NextRequest,
  input: {
    readonly instanceId: string;
    readonly userId: string;
    readonly state: string;
  },
): Promise<GitLabConnectionDependencies> {
  const intent = await readGitLabConsentIntent(getPrisma(), input);
  if (
    intent === null ||
    intent.instanceAppId === null ||
    gitLabInstanceId(intent.sourceBaseUrl) !== input.instanceId
  )
    throw new Error("gitlab_connection_intent_unavailable");
  return createGitLabInstanceConnectionDependencies(request, {
    instanceId: input.instanceId,
    userId: input.userId,
    appId: intent.instanceAppId,
  });
}

/**
 * Removing access needs no provider call, so it works even when the app is no
 * longer usable or the feature was switched off.
 */
export async function createGitLabInstanceDisconnectDependencies(
  request: NextRequest,
  input: { readonly instanceId: string; readonly userId: string },
): Promise<
  Pick<GitLabConnectionDependencies, "configuration" | "store" | "principals">
> {
  const secret = process.env.AUTH_SECRET;
  const rows = await getPrisma().gitLabUserAuthorization.findMany({
    where: { userId: input.userId, instanceAppId: { not: null } },
    select: { sourceBaseUrl: true, clientId: true, instanceAppId: true },
  });
  const row = rows.find(
    (item) => gitLabInstanceId(item.sourceBaseUrl) === input.instanceId,
  );
  if (!row?.instanceAppId || !secret?.trim()) throw unavailable();
  return {
    configuration: {
      sourceBaseUrl: row.sourceBaseUrl,
      clientId: row.clientId,
      callbackUrl: gitLabInstanceCallbackUrl(row.sourceBaseUrl),
      instanceAppId: row.instanceAppId,
    },
    store: new PrismaGitLabConnectionStore(getPrisma()),
    principals: createScmConnectionPrincipals(request, secret),
  };
}

export type GitLabInstanceConnection = {
  readonly instanceId: string;
  readonly baseUrl: string;
  /** Whether there is an app this user may authorize with. */
  readonly authorizable: boolean;
  readonly status: GitLabConnectionStatus;
};

/**
 * The instances this user has a grant or an own app on, plus `requested` when
 * it has a default app. No provider IO.
 */
export async function listGitLabInstanceConnections(
  userId: string,
  requested: string | null,
): Promise<readonly GitLabInstanceConnection[]> {
  const prisma = getPrisma();
  const [grants, apps] = await Promise.all([
    prisma.gitLabUserAuthorization.findMany({
      where: { userId, instanceAppId: { not: null } },
      select: { sourceBaseUrl: true },
    }),
    prisma.gitLabInstanceApp.findMany({
      where: { ownerUserId: userId },
      select: { instance: { select: { baseUrl: true } } },
    }),
  ]);
  const baseUrls = new Set([
    ...grants.map((row) => row.sourceBaseUrl),
    ...apps.map((app) => app.instance.baseUrl),
    ...(requested ? [requested] : []),
  ]);
  const store = new PrismaGitLabConnectionStore(prisma);
  const connections = await Promise.all(
    [...baseUrls].sort().map(async (baseUrl) => {
      const instanceId = gitLabInstanceId(baseUrl);
      const app = await findGitLabInstanceApp(prisma, { instanceId, userId });
      const granted = grants.some((row) => row.sourceBaseUrl === baseUrl);
      if (app === null && !granted) return null;
      const status: GitLabConnectionStatus = await store.read(userId, {
        sourceBaseUrl: baseUrl,
        // No usable app: a placeholder client id reads as "reconnect required".
        clientId: app?.clientId ?? "unavailable",
        callbackUrl: gitLabInstanceCallbackUrl(baseUrl),
        instanceAppId: app?.appId ?? "unavailable",
      });
      return { instanceId, baseUrl, authorizable: app !== null, status };
    }),
  );
  return connections.filter((item) => item !== null);
}
