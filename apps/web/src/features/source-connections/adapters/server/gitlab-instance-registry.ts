import {
  decryptServerToken,
  encryptServerToken,
  getTokenEncryptionStatus,
} from "@reviewrouter/features-auth";
import {
  createUserGitLabFetch,
  GitLabInstanceError,
  gitLabInstanceCallbackPath,
  selectGitLabInstanceApp,
  type GitLabInstanceAppRegistration,
  type GitLabInstanceRegistryPort,
} from "@reviewrouter/features-gitlab-integration";
import type { PrismaClient } from "@reviewrouter/platform-db";
import { resolveReviewRouterPublicWebUrl } from "../../../workflow-provisioning/server";

const maxInstancesPerUser = 3;

/**
 * Off by default, and then only for the listed user ids (`all` for everyone).
 * The deny list holds our own public addresses, which pass a "public address"
 * check, so without it the feature stays off.
 */
export function gitLabInstancesConfiguration(userId: string): {
  readonly deniedCidrs: readonly string[];
} | null {
  if (process.env.REVIEW_ROUTER_GITLAB_INSTANCES_ENABLED !== "1") return null;
  const allowed = list(
    process.env.REVIEW_ROUTER_GITLAB_INSTANCES_ALLOWED_USERS,
  );
  if (!allowed.includes("all") && !allowed.includes(userId)) return null;
  const deniedCidrs = list(
    process.env.REVIEW_ROUTER_GITLAB_INSTANCES_DENIED_CIDRS,
  );
  if (deniedCidrs.length === 0 || !getTokenEncryptionStatus().configured)
    return null;
  return { deniedCidrs };
}

function list(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function createGitLabInstanceFetch(configuration: {
  readonly deniedCidrs: readonly string[];
}): typeof fetch {
  return createUserGitLabFetch(configuration);
}

export function gitLabInstanceCallbackUrl(baseUrl: string): string {
  return (
    resolveReviewRouterPublicWebUrl() + gitLabInstanceCallbackPath(baseUrl)
  );
}

/** Binds a ciphertext to its row, so it cannot be moved to another app. */
export function gitLabInstanceAppSecretBinding(input: {
  readonly instanceId: string;
  readonly ownerUserId: string;
}): string {
  return `gitlab-instance-app:${input.instanceId}:${input.ownerUserId}`;
}

export class PrismaGitLabInstanceRegistry implements GitLabInstanceRegistryPort {
  constructor(private readonly prisma: PrismaClient) {}

  async saveApp(input: GitLabInstanceAppRegistration): Promise<void> {
    const { instanceId, baseUrl, ownerUserId, clientId } = input;
    const encryptedClientSecret = encryptServerToken(
      input.clientSecret,
      process.env,
      gitLabInstanceAppSecretBinding(input),
    );
    await this.prisma.$transaction(async (tx) => {
      // Serializes one user's registrations, so the limit cannot be raced.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`reviewrouter:gitlab:instance-app:v1:${ownerUserId}`}, 0))`;
      const others = await tx.gitLabInstanceApp.count({
        where: { ownerUserId, instanceId: { not: instanceId } },
      });
      if (others >= maxInstancesPerUser)
        throw new GitLabInstanceError("gitlab_instance_limit");
      await tx.gitLabInstance.createMany({
        data: [{ id: instanceId, baseUrl, createdByUserId: ownerUserId }],
        skipDuplicates: true,
      });
      const instance = await tx.gitLabInstance.findUniqueOrThrow({
        where: { id: instanceId },
        select: { disabledAt: true },
      });
      if (instance.disabledAt !== null)
        throw new GitLabInstanceError("gitlab_instance_disabled");
      // A new application id has not been consented by an administrator yet.
      await tx.gitLabInstanceApp.updateMany({
        where: { instanceId, ownerUserId, clientId: { not: clientId } },
        data: { isInstanceDefault: false },
      });
      await tx.gitLabInstanceApp.upsert({
        where: { instanceId_ownerUserId: { instanceId, ownerUserId } },
        create: { instanceId, ownerUserId, clientId, encryptedClientSecret },
        update: { clientId, encryptedClientSecret },
      });
    });
  }
}

/** The owner's registrations. The secret is never selected. */
export async function listGitLabInstanceApps(
  prisma: PrismaClient,
  ownerUserId: string,
): Promise<readonly { baseUrl: string; clientId: string }[]> {
  const apps = await prisma.gitLabInstanceApp.findMany({
    where: { ownerUserId },
    select: { clientId: true, instance: { select: { baseUrl: true } } },
    orderBy: { createdAt: "asc" },
  });
  return apps.map((app) => ({
    baseUrl: app.instance.baseUrl,
    clientId: app.clientId,
  }));
}

/**
 * The app this user may consent with on the instance. `appId` pins it to the
 * one an intent or grant was created with.
 */
export async function findGitLabInstanceApp(
  prisma: PrismaClient,
  input: {
    readonly instanceId: string;
    readonly userId: string;
    readonly appId?: string | null;
  },
): Promise<{
  readonly appId: string;
  readonly baseUrl: string;
  readonly clientId: string;
  readonly clientSecret: string;
} | null> {
  const apps = await prisma.gitLabInstanceApp.findMany({
    where: {
      instanceId: input.instanceId,
      instance: { disabledAt: null },
      ...(input.appId ? { id: input.appId } : {}),
      OR: [{ ownerUserId: input.userId }, { isInstanceDefault: true }],
    },
    select: {
      id: true,
      ownerUserId: true,
      isInstanceDefault: true,
      clientId: true,
      encryptedClientSecret: true,
      instance: { select: { baseUrl: true } },
    },
  });
  const app = selectGitLabInstanceApp(apps, input.userId);
  if (app === null) return null;
  return {
    appId: app.id,
    baseUrl: app.instance.baseUrl,
    clientId: app.clientId,
    clientSecret: decryptServerToken(
      app.encryptedClientSecret,
      process.env,
      gitLabInstanceAppSecretBinding({
        instanceId: input.instanceId,
        ownerUserId: app.ownerUserId,
      }),
    ),
  };
}
