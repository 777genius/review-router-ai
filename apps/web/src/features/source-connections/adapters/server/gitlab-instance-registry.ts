import {
  decryptServerToken,
  encryptServerToken,
  getTokenEncryptionStatus,
} from "@reviewrouter/features-auth";
import {
  createUserGitLabFetch,
  GitLabInstanceError,
  gitLabInstanceAppSecretBinding,
  gitLabInstanceCallbackPath,
  gitLabInstanceId,
  selectGitLabInstanceApp,
  type GitLabInstanceAppRegistration,
  type GitLabInstanceRegistryPort,
} from "@reviewrouter/features-gitlab-integration";
import type { Prisma } from "@prisma/client";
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

export class PrismaGitLabInstanceRegistry implements GitLabInstanceRegistryPort {
  constructor(private readonly prisma: PrismaClient) {}

  /** The instance of a token setup: no app, only the trusted issuer. */
  async saveInstance(input: {
    readonly baseUrl: string;
    readonly userId: string;
  }): Promise<void> {
    await this.prisma.$transaction((tx) =>
      claimGitLabInstance(tx, {
        ...input,
        instanceId: gitLabInstanceId(input.baseUrl),
      }),
    );
  }

  async saveApp(input: GitLabInstanceAppRegistration): Promise<void> {
    const { instanceId, baseUrl, ownerUserId, clientId } = input;
    const encryptedClientSecret = encryptServerToken(
      input.clientSecret,
      process.env,
      gitLabInstanceAppSecretBinding(input),
    );
    await this.prisma.$transaction(async (tx) => {
      await claimGitLabInstance(tx, {
        instanceId,
        baseUrl,
        userId: ownerUserId,
      });
      const attempt = await tx.gitLabInstanceRegistrationAttempt.findUnique({
        where: { instanceId_ownerUserId: { instanceId, ownerUserId } },
      });
      const existing = await tx.gitLabInstanceApp.findUnique({
        where: { instanceId_ownerUserId: { instanceId, ownerUserId } },
      });
      if (existing && existing.clientId !== clientId)
        throw new Error(
          "gitlab_instance_app_replacement_requires_confirmation",
        );
      // An ambiguous external write must be reconciled before saving an app.
      if (
        !existing &&
        attempt &&
        attempt.status !== "failed" &&
        attempt.recoveredClientId !== clientId
      )
        throw new Error("gitlab_instance_app_registration_unknown");
      if (existing) {
        await tx.gitLabInstanceApp.update({
          where: { id: existing.id },
          data: { encryptedClientSecret },
        });
      } else {
        await tx.gitLabInstanceApp.create({
          data: {
            instanceId,
            ownerUserId,
            clientId,
            encryptedClientSecret,
            ...(attempt?.recoveredClientId === clientId
              ? {
                  autoRegistered: true,
                  expectedExternalUserId: attempt.externalUserId,
                }
              : {}),
          },
        });
        if (attempt?.recoveredClientId === clientId)
          await tx.gitLabInstanceRegistrationAttempt.update({
            where: { id: attempt.id },
            data: { status: "completed" },
          });
      }
    });
  }
}

/** Creates the registry row, within the per-user limit and unless disabled. */
export async function claimGitLabInstance(
  tx: Prisma.TransactionClient,
  input: {
    readonly instanceId: string;
    readonly baseUrl: string;
    readonly userId: string;
  },
): Promise<void> {
  const { instanceId, baseUrl, userId } = input;
  // Serializes one user's registrations, so the limit cannot be raced.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`reviewrouter:gitlab:instance-app:v1:${userId}`}, 0))`;
  const others = await tx.gitLabInstance.count({
    where: {
      id: { not: instanceId },
      OR: [
        { createdByUserId: userId },
        { apps: { some: { ownerUserId: userId } } },
      ],
    },
  });
  if (others >= maxInstancesPerUser)
    throw new GitLabInstanceError("gitlab_instance_limit");
  await tx.gitLabInstance.createMany({
    data: [{ id: instanceId, baseUrl, createdByUserId: userId }],
    skipDuplicates: true,
  });
  const instance = await tx.gitLabInstance.findUniqueOrThrow({
    where: { id: instanceId },
    select: { disabledAt: true },
  });
  if (instance.disabledAt !== null)
    throw new GitLabInstanceError("gitlab_instance_disabled");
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
