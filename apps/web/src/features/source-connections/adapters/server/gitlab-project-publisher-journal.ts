import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import type {
  GitLabPublisherJournal,
  GitLabPublisherPhase,
} from "@reviewrouter/features-gitlab-integration";

const allowed: Readonly<
  Record<
    Exclude<GitLabPublisherPhase, "completed" | "repair_required">,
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

/** Durable, non-secret receipts; never infer that a pending provider call failed. */
export class PrismaGitLabPublisherJournal implements GitLabPublisherJournal {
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

  async requireRepair(attemptId: string): Promise<void> {
    await this.prisma.gitLabProjectProvisioning.updateMany({
      where: {
        id: attemptId,
        phase: { notIn: ["completed", "repair_required"] },
      },
      data: { phase: "repair_required" },
    });
  }
}
