import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import type {
  GitLabPublisherJournal,
  GitLabPublisherPhase,
} from "@reviewrouter/features-gitlab-integration";

const allowed: Readonly<
  Record<
    Exclude<
      GitLabPublisherPhase,
      "completed" | "suspended" | "repair_required"
    >,
    GitLabPublisherPhase
  >
> = {
  claimed: "account_pending",
  account_pending: "account_created",
  account_created: "membership_pending",
  membership_pending: "membership_created",
  membership_created: "token_pending",
  token_pending: "token_created",
  token_created: "installing",
  installing: "completed",
};

export type GitLabReusablePublisher = Readonly<{
  attemptId: string;
  accountId: string;
  tokenId: string;
  installationId: string;
  phase: "completed" | "suspended";
}>;
export type GitLabPublisherResumeIdentity = Readonly<{
  projectId: string;
  fullName: string;
  workspaceId: string;
  userId: string;
  authorizationId: string;
  authorizationRevision: number;
}>;
export interface GitLabPublisherResumeJournal {
  findReusable(
    input: GitLabPublisherResumeIdentity,
  ): Promise<GitLabReusablePublisher | null>;
  resume(
    input: GitLabPublisherResumeIdentity & {
      readonly receipt: GitLabReusablePublisher;
    },
  ): Promise<void>;
}

/** Durable, non-secret receipts; never infer that a pending provider call failed. */
export class PrismaGitLabPublisherJournal
  implements GitLabPublisherJournal, GitLabPublisherResumeJournal
{
  constructor(private readonly prisma: PrismaClient) {}

  async begin(input: {
    readonly projectId: string;
    readonly workspaceId: string;
    readonly userId: string;
    readonly authorizationId: string;
    readonly authorizationRevision: number;
  }): Promise<{ readonly attemptId: string; readonly username: string }> {
    const attemptId = randomUUID();
    const username = `reviewrouter_${attemptId.replaceAll("-", "")}`;
    try {
      await this.prisma.$transaction(async (tx) => {
        const authorization = await tx.gitLabUserAuthorization.findFirst({
          where: {
            id: input.authorizationId,
            userId: input.userId,
            sourceBaseUrl: "https://gitlab.com",
            revision: input.authorizationRevision,
            status: "active",
            scope: "api",
            accessTokenExpiresAt: { gt: new Date() },
          },
          select: { id: true },
        });
        if (!authorization) throw new Error("gitlab_connection_changed");
        await tx.gitLabProjectProvisioning.create({
          data: {
            id: attemptId,
            username,
            userId: input.userId,
            workspaceId: input.workspaceId,
            authorizationId: input.authorizationId,
            authorizationRevision: input.authorizationRevision,
            projectId: input.projectId,
            phase: "claimed",
          },
        });
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new Error("gitlab_project_setup_existing_or_repair_required");
      }
      throw error;
    }
    return { attemptId, username };
  }

  async transition(input: {
    readonly attemptId: string;
    readonly from: GitLabPublisherPhase;
    readonly to: GitLabPublisherPhase;
    readonly accountId?: string | undefined;
    readonly tokenId?: string | undefined;
  }): Promise<void> {
    if (
      input.from === "completed" ||
      input.from === "suspended" ||
      input.from === "repair_required" ||
      allowed[input.from] !== input.to ||
      (input.to === "account_created") !== (input.accountId !== undefined) ||
      (input.to === "token_created") !== (input.tokenId !== undefined)
    )
      throw new Error("gitlab_project_setup_transition_invalid");
    const result = await this.prisma.gitLabProjectProvisioning.updateMany({
      where: { id: input.attemptId, phase: input.from },
      data: {
        phase: input.to,
        ...(input.accountId === undefined
          ? {}
          : { accountId: input.accountId }),
        ...(input.tokenId === undefined ? {} : { tokenId: input.tokenId }),
      },
    });
    if (result.count !== 1) throw new Error("gitlab_project_setup_changed");
  }

  async findReusable(
    input: GitLabPublisherResumeIdentity,
  ): Promise<GitLabReusablePublisher | null> {
    const row = await this.prisma.gitLabProjectProvisioning.findUnique({
      where: { projectId: input.projectId },
    });
    if (!row || (row.phase !== "suspended" && row.phase !== "completed"))
      return null;
    if (
      row.userId !== input.userId ||
      row.workspaceId !== input.workspaceId ||
      row.authorizationId !== input.authorizationId ||
      !row.accountId ||
      !row.tokenId
    )
      throw new Error("gitlab_project_setup_existing_or_repair_required");
    const repo = await this.prisma.repositoryConnection.findUnique({
      where: {
        provider_externalRepositoryId_sourceBaseUrl: {
          provider: "gitlab",
          externalRepositoryId: input.projectId,
          sourceBaseUrl: "https://gitlab.com",
        },
      },
      select: {
        workspaceId: true,
        fullName: true,
        selected: true,
        gitlabInstallationId: true,
        gitlabInstallation: {
          select: {
            workspaceId: true,
            status: true,
            namespacePath: true,
            sourceBaseUrl: true,
          },
        },
      },
    });
    if (
      !repo ||
      !repo.selected ||
      repo.workspaceId !== input.workspaceId ||
      repo.fullName !== input.fullName ||
      !repo.gitlabInstallationId ||
      repo.gitlabInstallation?.status !== "active" ||
      repo.gitlabInstallation.workspaceId !== input.workspaceId ||
      repo.gitlabInstallation.namespacePath !== input.fullName ||
      repo.gitlabInstallation.sourceBaseUrl !== "https://gitlab.com"
    )
      throw new Error("gitlab_project_setup_repair_required");
    return {
      attemptId: row.id,
      accountId: row.accountId,
      tokenId: row.tokenId,
      installationId: repo.gitlabInstallationId,
      phase: row.phase,
    };
  }

  async resume(
    input: GitLabPublisherResumeIdentity & {
      readonly receipt: GitLabReusablePublisher;
    },
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // The disconnect path updates this same authorization row before the
      // receipt. Lock it so a late reactivation cannot cross a disconnect.
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "GitLabUserAuthorization"
        WHERE "id" = ${input.authorizationId} AND "userId" = ${input.userId}
          AND "sourceBaseUrl" = 'https://gitlab.com' AND "scope" = 'api'
          AND "status" = 'active' AND "revision" = ${input.authorizationRevision}
          AND "accessTokenExpiresAt" > clock_timestamp()
        FOR UPDATE
      `;
      if (rows.length !== 1) throw new Error("gitlab_connection_changed");
      const changed = await tx.gitLabProjectProvisioning.updateMany({
        where: {
          id: input.receipt.attemptId,
          projectId: input.projectId,
          workspaceId: input.workspaceId,
          userId: input.userId,
          authorizationId: input.authorizationId,
          phase: input.receipt.phase,
          accountId: input.receipt.accountId,
          tokenId: input.receipt.tokenId,
        },
        data: {
          phase: "completed",
          authorizationRevision: input.authorizationRevision,
        },
      });
      if (changed.count !== 1) throw new Error("gitlab_project_setup_changed");
    });
  }

  async requireRepair(attemptId: string): Promise<void> {
    await this.prisma.gitLabProjectProvisioning.updateMany({
      where: {
        id: attemptId,
        phase: { notIn: ["completed", "suspended", "repair_required"] },
      },
      data: { phase: "repair_required" },
    });
  }
}
