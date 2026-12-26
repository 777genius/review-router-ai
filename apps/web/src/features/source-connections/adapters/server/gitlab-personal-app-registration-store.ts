import { randomUUID } from "node:crypto";
import { encryptServerToken } from "@reviewrouter/features-auth";
import { gitLabInstanceAppSecretBinding } from "@reviewrouter/features-gitlab-integration";
import type { PrismaClient } from "@reviewrouter/platform-db";
import type { GitLabAppRegistrationStore } from "../../application/register-gitlab-personal-app";
import { claimGitLabInstance } from "./gitlab-instance-registry";

export function createGitLabAppRegistrationStore(
  prisma: PrismaClient,
  input: {
    readonly instanceId: string;
    readonly baseUrl: string;
    readonly ownerUserId: string;
  },
): GitLabAppRegistrationStore {
  const { instanceId, ownerUserId } = input;
  const where = { instanceId_ownerUserId: { instanceId, ownerUserId } };
  return {
    async reserve(externalUserId) {
      return prisma.$transaction(async (tx) => {
        await claimGitLabInstance(tx, {
          instanceId,
          baseUrl: input.baseUrl,
          userId: ownerUserId,
        });
        const existing = await tx.gitLabInstanceApp.findFirst({
          where: {
            instanceId,
            OR: [{ ownerUserId }, { isInstanceDefault: true }],
          },
        });
        if (existing) return { kind: "existing" } as const;
        const previous = await tx.gitLabInstanceRegistrationAttempt.findUnique({
          where,
        });
        if (previous && previous.status !== "failed")
          return { kind: "uncertain" } as const;
        const id = randomUUID();
        await tx.gitLabInstanceRegistrationAttempt.upsert({
          where,
          create: {
            id,
            instanceId,
            ownerUserId,
            externalUserId,
            status: "reserved",
          },
          update: {
            id,
            externalUserId,
            recoveredClientId: null,
            status: "reserved",
            createdAt: new Date(),
          },
        });
        return { kind: "winner", attemptId: id } as const;
      });
    },
    readAttempt: () =>
      prisma.gitLabInstanceRegistrationAttempt.findUnique({ where }),
    async finish(attemptId, app) {
      const encryptedClientSecret = encryptServerToken(
        app.clientSecret,
        process.env,
        gitLabInstanceAppSecretBinding(input),
      );
      await prisma.$transaction(async (tx) => {
        await claimGitLabInstance(tx, {
          instanceId,
          baseUrl: input.baseUrl,
          userId: ownerUserId,
        });
        const attempt = await tx.gitLabInstanceRegistrationAttempt.findUnique({
          where,
        });
        if (attempt?.id !== attemptId || attempt.status !== "reserved")
          throw new Error("registration_attempt_changed");
        await tx.gitLabInstanceApp.create({
          data: {
            instanceId,
            ownerUserId,
            clientId: app.clientId,
            encryptedClientSecret,
            autoRegistered: true,
            expectedExternalUserId: attempt.externalUserId,
          },
        });
        await tx.gitLabInstanceRegistrationAttempt.update({
          where: { id: attemptId },
          data: { status: "completed" },
        });
      });
    },
    async recover(attemptId, clientId) {
      // Serialize with both automatic finish and manual save. A late response
      // must never replace an explicitly reconciled client.
      await prisma.$transaction(async (tx) => {
        await claimGitLabInstance(tx, {
          instanceId,
          baseUrl: input.baseUrl,
          userId: ownerUserId,
        });
        const result = await tx.gitLabInstanceRegistrationAttempt.updateMany({
          where: {
            id: attemptId,
            instanceId,
            ownerUserId,
            status: { in: ["reserved", "unknown"] },
          },
          data: { recoveredClientId: clientId, status: "unknown" },
        });
        if (result.count !== 1) throw new Error("registration_attempt_changed");
      });
    },
    async mark(attemptId, status) {
      // A stale request must never downgrade an atomically completed registration.
      await prisma.gitLabInstanceRegistrationAttempt.updateMany({
        where: {
          id: attemptId,
          instanceId,
          ownerUserId,
          status: "reserved",
        },
        data: { status },
      });
    },
  };
}
