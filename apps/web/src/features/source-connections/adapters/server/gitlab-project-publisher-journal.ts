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
      "installing" | "completed" | "suspended" | "repair_required"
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
};

export type GitLabReusablePublisher = Readonly<{
  attemptId: string;
  accountId: string;
  tokenId: string;
  installationId: string;
  phase: "completed" | "suspended";
  /** Present only when this same project was renamed on GitLab. */
  recordedFullName?: string | undefined;
}>;
export type GitLabPublisherResumeIdentity = Readonly<{
  projectId: string;
  fullName: string;
  workspaceId: string;
  userId: string;
  authorizationId: string;
  authorizationRevision: number;
}>;
export type GitLabPublisherRotationIdentity = GitLabPublisherResumeIdentity &
  Readonly<{
    attemptId: string;
    accountId: string;
    tokenId: string;
    installationId: string;
  }>;
export type GitLabManagedBranchReceipt = Readonly<{
  name: string;
  baseSha: string;
  commitSha: string | null;
  runtimeImage: string;
  baseHasRootCi: boolean;
  state: "create_pending" | "protect_pending" | "ready" | "repair_required";
}>;
type PermissionReceipt = Readonly<{ id: string; version: string }>;
export interface GitLabPublisherResumeJournal {
  capturePermissionReceipt(
    input: Omit<GitLabPublisherResumeIdentity, "fullName">,
  ): Promise<PermissionReceipt | null>;
  suspendForPermissionLoss(
    input: Omit<GitLabPublisherResumeIdentity, "fullName"> & {
      readonly receipt: PermissionReceipt | null;
    },
  ): Promise<void>;
  findReusable(
    input: GitLabPublisherResumeIdentity,
  ): Promise<GitLabReusablePublisher | null>;
  resume(
    input: GitLabPublisherResumeIdentity & {
      readonly receipt: GitLabReusablePublisher;
    },
    transaction?: Prisma.TransactionClient,
  ): Promise<void>;
  completeInstallation(
    input: GitLabPublisherResumeIdentity & { readonly attemptId: string },
    transaction: Prisma.TransactionClient,
  ): Promise<void>;
}

/** Durable, non-secret receipts; never infer that a pending provider call failed. */
export class PrismaGitLabPublisherJournal
  implements GitLabPublisherJournal, GitLabPublisherResumeJournal
{
  constructor(private readonly prisma: PrismaClient) {}

  /** Persist the random branch identity before any GitLab mutation. */
  async claimManagedBranch(
    input: GitLabPublisherRotationIdentity & {
      readonly baseSha: string;
      readonly runtimeImage: string;
      readonly baseHasRootCi: boolean;
    },
  ): Promise<GitLabManagedBranchReceipt> {
    const attempt = input.attemptId.replaceAll("-", "");
    if (
      !/^[a-f0-9]{32}$/u.test(attempt) ||
      !/^[a-f0-9]{40}$/u.test(input.baseSha) ||
      !/^ghcr\.io\/777genius\/review-router-gitlab-runtime@sha256:[a-f0-9]{64}$/u.test(
        input.runtimeImage,
      ) ||
      typeof input.baseHasRootCi !== "boolean"
    )
      throw new Error("gitlab_managed_branch_input_invalid");
    const name = `reviewrouter/managed-${attempt}`;
    await this.prisma.$transaction(async (tx) => {
      await lockCurrentAuthorization(tx, input);
      await assertSelectedInventory(tx, input, input.installationId);
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        UPDATE "GitLabProjectProvisioning" SET "managedBranchName" = ${name},
          "managedBranchBaseSha" = ${input.baseSha}, "managedBranchRuntimeImage" = ${input.runtimeImage},
          "managedBranchBaseHasRootCi" = ${input.baseHasRootCi}, "managedBranchState" = 'create_pending',
          "updatedAt" = clock_timestamp()
        WHERE "id" = ${input.attemptId}::uuid AND "projectId" = ${input.projectId}
          AND "workspaceId" = ${input.workspaceId} AND "userId" = ${input.userId}
          AND "authorizationId" = ${input.authorizationId} AND "authorizationRevision" = ${input.authorizationRevision}
          AND "phase" = 'completed' AND "accountId" = ${input.accountId} AND "tokenId" = ${input.tokenId}
          AND "managedBranchState" IS NULL
        RETURNING "id"::text AS id
      `;
      if (rows.length !== 1)
        throw new Error("gitlab_managed_branch_receipt_changed");
    });
    return {
      name,
      baseSha: input.baseSha,
      commitSha: null,
      runtimeImage: input.runtimeImage,
      baseHasRootCi: input.baseHasRootCi,
      state: "create_pending",
    };
  }

  /** A pending or unknown effect remains pending; it is never inferred absent. */
  async readManagedBranch(
    input: GitLabPublisherRotationIdentity,
  ): Promise<GitLabManagedBranchReceipt | null> {
    return this.prisma.$transaction(async (tx) => {
      await lockCurrentAuthorization(tx, input);
      await assertSelectedInventory(tx, input, input.installationId);
      const rows = await tx.$queryRaw<
        Array<GitLabManagedBranchReceipt | { state: null }>
      >`
        SELECT "managedBranchName" AS name, "managedBranchBaseSha" AS "baseSha",
          "managedBranchCommitSha" AS "commitSha", "managedBranchRuntimeImage" AS "runtimeImage",
          "managedBranchBaseHasRootCi" AS "baseHasRootCi", "managedBranchState" AS state
        FROM "GitLabProjectProvisioning" WHERE "id" = ${input.attemptId}::uuid
          AND "projectId" = ${input.projectId} AND "workspaceId" = ${input.workspaceId}
          AND "userId" = ${input.userId} AND "authorizationId" = ${input.authorizationId}
          AND "authorizationRevision" = ${input.authorizationRevision} AND "phase" = 'completed'
          AND "accountId" = ${input.accountId} AND "tokenId" = ${input.tokenId}
      `;
      if (rows.length !== 1)
        throw new Error("gitlab_managed_branch_receipt_changed");
      return rows[0]!.state === null
        ? null
        : (rows[0] as GitLabManagedBranchReceipt);
    });
  }

  /** Record creation before protection; mark ready only after provider attestation. */
  async advanceManagedBranch(
    input: GitLabPublisherRotationIdentity & {
      readonly branch: string;
      readonly commitSha: string;
      readonly from: "create_pending" | "protect_pending";
    },
  ): Promise<void> {
    if (
      !/^reviewrouter\/managed-[a-f0-9]{32}$/u.test(input.branch) ||
      !/^[a-f0-9]{40}$/u.test(input.commitSha) ||
      !["create_pending", "protect_pending"].includes(input.from)
    )
      throw new Error("gitlab_managed_branch_input_invalid");
    await this.prisma.$transaction(async (tx) => {
      await lockCurrentAuthorization(tx, input);
      await assertSelectedInventory(tx, input, input.installationId);
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        UPDATE "GitLabProjectProvisioning" SET "managedBranchCommitSha" = ${input.commitSha},
          "managedBranchState" = ${input.from === "create_pending" ? "protect_pending" : "ready"},
          "updatedAt" = clock_timestamp()
        WHERE "id" = ${input.attemptId}::uuid AND "projectId" = ${input.projectId}
          AND "workspaceId" = ${input.workspaceId} AND "userId" = ${input.userId}
          AND "authorizationId" = ${input.authorizationId} AND "authorizationRevision" = ${input.authorizationRevision}
          AND "phase" = 'completed' AND "accountId" = ${input.accountId} AND "tokenId" = ${input.tokenId}
          AND "managedBranchName" = ${input.branch} AND "managedBranchState" = ${input.from}
          AND (${input.from} = 'create_pending' OR "managedBranchCommitSha" = ${input.commitSha})
        RETURNING "id"::text AS id
      `;
      if (rows.length !== 1)
        throw new Error("gitlab_managed_branch_receipt_changed");
    });
  }

  async capturePermissionReceipt(
    input: Omit<GitLabPublisherResumeIdentity, "fullName">,
  ): Promise<PermissionReceipt | null> {
    const rows = await this.prisma.$queryRaw<PermissionReceipt[]>`
      SELECT "id"::text AS id, xmin::text AS version
      FROM "GitLabProjectProvisioning"
      WHERE "projectId" = ${input.projectId} AND "workspaceId" = ${input.workspaceId}
        AND "userId" = ${input.userId} AND "authorizationId" = ${input.authorizationId}
    `;
    return rows[0] ?? null;
  }

  /** Deny future CI sessions when the grant owner loses this project's access. */
  async suspendForPermissionLoss(
    input: Omit<GitLabPublisherResumeIdentity, "fullName"> & {
      readonly receipt: PermissionReceipt | null;
    },
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await lockCurrentAuthorization(tx, input);
      if (!input.receipt) {
        const rows = await tx.gitLabProjectProvisioning.findMany({
          where: {
            projectId: input.projectId,
            workspaceId: input.workspaceId,
            userId: input.userId,
            authorizationId: input.authorizationId,
          },
          select: { id: true },
          take: 1,
        });
        if (rows.length) throw new Error("gitlab_project_setup_changed");
        return;
      }
      // xmin is the database's row version, so even same-millisecond receipt
      // updates cannot be overwritten by an older provider response.
      const changed = await tx.$executeRaw`
        UPDATE "GitLabProjectProvisioning"
        SET "phase" = CASE WHEN "phase" IN ('completed', 'suspended') THEN 'suspended' ELSE 'repair_required' END,
            "updatedAt" = clock_timestamp()
        WHERE "id" = ${input.receipt.id}::uuid AND xmin::text = ${input.receipt.version}
          AND "projectId" = ${input.projectId} AND "workspaceId" = ${input.workspaceId}
          AND "userId" = ${input.userId} AND "authorizationId" = ${input.authorizationId}
      `;
      if (changed !== 1) throw new Error("gitlab_project_setup_changed");
    });
  }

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
        await lockCurrentAuthorization(tx, input);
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
      input.from === "installing" ||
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
    const stored = await this.prisma.repositoryConnection.findUnique({
      where: {
        provider_externalRepositoryId_sourceBaseUrl: {
          provider: "gitlab",
          externalRepositoryId: input.projectId,
          sourceBaseUrl: "https://gitlab.com",
        },
      },
      select: {
        fullName: true,
        gitlabInstallation: { select: { sourceKind: true } },
      },
    });
    if (
      !stored ||
      (stored.fullName !== input.fullName &&
        stored.gitlabInstallation?.sourceKind !== "project")
    )
      throw new Error("gitlab_project_setup_repair_required");
    const installationId = await assertSelectedInventory(this.prisma, {
      ...input,
      fullName: stored.fullName,
    });
    return {
      attemptId: row.id,
      accountId: row.accountId,
      tokenId: row.tokenId,
      installationId,
      phase: row.phase,
      ...(stored.fullName !== input.fullName
        ? { recordedFullName: stored.fullName }
        : {}),
    };
  }

  async resume(
    input: GitLabPublisherResumeIdentity & {
      readonly receipt: GitLabReusablePublisher;
    },
    transaction?: Prisma.TransactionClient,
  ): Promise<void> {
    const apply = async (tx: Prisma.TransactionClient) => {
      // Serialize against disconnect and consent replacement before completing.
      await lockCurrentAuthorization(tx, input);
      await assertSelectedInventory(tx, input, input.receipt.installationId);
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
    };
    if (transaction) await apply(transaction);
    else await this.prisma.$transaction(apply);
  }

  async completeInstallation(
    input: GitLabPublisherResumeIdentity & { readonly attemptId: string },
    transaction: Prisma.TransactionClient,
  ): Promise<void> {
    await lockCurrentAuthorization(transaction, input);
    await assertSelectedInventory(transaction, input);
    const changed = await transaction.gitLabProjectProvisioning.updateMany({
      where: {
        id: input.attemptId,
        projectId: input.projectId,
        workspaceId: input.workspaceId,
        userId: input.userId,
        authorizationId: input.authorizationId,
        authorizationRevision: input.authorizationRevision,
        phase: "installing",
      },
      data: { phase: "completed" },
    });
    if (changed.count !== 1) throw new Error("gitlab_project_setup_changed");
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

  /** Claim one replacement before any provider mutation; interrupted claims are never replayed. */
  async beginRotation(input: GitLabPublisherRotationIdentity): Promise<string> {
    const rotationAttemptId = randomUUID();
    await this.prisma.$transaction(async (tx) => {
      await lockCurrentAuthorization(tx, input);
      await assertSelectedInventory(tx, input, input.installationId);
      const changed = await tx.gitLabProjectProvisioning.updateMany({
        where: {
          id: input.attemptId,
          projectId: input.projectId,
          workspaceId: input.workspaceId,
          userId: input.userId,
          authorizationId: input.authorizationId,
          authorizationRevision: input.authorizationRevision,
          phase: "completed",
          accountId: input.accountId,
          tokenId: input.tokenId,
          rotationAttemptId: null,
          replacementTokenId: null,
        },
        data: { phase: "rotation_create_pending", rotationAttemptId },
      });
      if (changed.count !== 1) throw new Error("gitlab_project_setup_changed");
    });
    return rotationAttemptId;
  }

  /** Records only the replacement ID; token bytes remain in the caller's memory. */
  async recordRotationToken(
    input: GitLabPublisherRotationIdentity & {
      rotationAttemptId: string;
      replacementTokenId: string;
    },
  ): Promise<void> {
    if (
      !/^[1-9][0-9]{0,15}$/u.test(input.replacementTokenId) ||
      !Number.isSafeInteger(Number(input.replacementTokenId)) ||
      input.replacementTokenId === input.tokenId
    )
      throw new Error("gitlab_project_setup_transition_invalid");
    await this.advanceRotation(
      input,
      "rotation_create_pending",
      "rotation_file_pending",
      {
        replacementTokenId: input.replacementTokenId,
      },
    );
  }

  async recordRotationFile(
    input: GitLabPublisherRotationIdentity & {
      rotationAttemptId: string;
      replacementTokenId: string;
    },
  ): Promise<void> {
    await this.advanceRotation(
      input,
      "rotation_file_pending",
      "rotation_retire_pending",
    );
  }

  /** Called only after the old exact token is confirmed retired. */
  async completeRotation(
    input: GitLabPublisherRotationIdentity & {
      rotationAttemptId: string;
      replacementTokenId: string;
    },
  ): Promise<void> {
    await this.advanceRotation(input, "rotation_retire_pending", "completed", {
      tokenId: input.replacementTokenId,
      rotationAttemptId: null,
      replacementTokenId: null,
    });
  }

  private async advanceRotation(
    input: GitLabPublisherRotationIdentity & {
      rotationAttemptId: string;
      replacementTokenId: string;
    },
    from:
      | "rotation_create_pending"
      | "rotation_file_pending"
      | "rotation_retire_pending",
    to: "rotation_file_pending" | "rotation_retire_pending" | "completed",
    data: {
      tokenId?: string;
      rotationAttemptId?: null;
      replacementTokenId?: string | null;
    } = {},
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await lockCurrentAuthorization(tx, input);
      await assertSelectedInventory(tx, input, input.installationId);
      const changed = await tx.gitLabProjectProvisioning.updateMany({
        where: {
          id: input.attemptId,
          projectId: input.projectId,
          workspaceId: input.workspaceId,
          userId: input.userId,
          authorizationId: input.authorizationId,
          authorizationRevision: input.authorizationRevision,
          phase: from,
          accountId: input.accountId,
          tokenId: input.tokenId,
          rotationAttemptId: input.rotationAttemptId,
          replacementTokenId:
            from === "rotation_create_pending"
              ? null
              : input.replacementTokenId,
        },
        data: { phase: to, ...data },
      });
      if (changed.count !== 1) throw new Error("gitlab_project_setup_changed");
    });
  }
}

/** A final database transition must observe the same active grant revision. */
async function lockCurrentAuthorization(
  tx: Prisma.TransactionClient,
  input: Pick<
    GitLabPublisherResumeIdentity,
    "authorizationId" | "userId" | "authorizationRevision"
  >,
): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "GitLabUserAuthorization"
    WHERE "id" = ${input.authorizationId} AND "userId" = ${input.userId}
      AND "sourceBaseUrl" = 'https://gitlab.com' AND "scope" = 'api'
      AND "status" = 'active' AND "revision" = ${input.authorizationRevision}
      AND "accessTokenExpiresAt" > clock_timestamp()
    FOR UPDATE
  `;
  if (rows.length !== 1) throw new Error("gitlab_connection_changed");
}

async function assertSelectedInventory(
  tx: Pick<Prisma.TransactionClient, "repositoryConnection">,
  input: GitLabPublisherResumeIdentity,
  installationId?: string,
): Promise<string> {
  const repo = await tx.repositoryConnection.findUnique({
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
    (installationId !== undefined &&
      repo.gitlabInstallationId !== installationId) ||
    repo.gitlabInstallation?.status !== "active" ||
    repo.gitlabInstallation.workspaceId !== input.workspaceId ||
    repo.gitlabInstallation.namespacePath !== input.fullName ||
    repo.gitlabInstallation.sourceBaseUrl !== "https://gitlab.com"
  ) {
    throw new Error("gitlab_project_setup_repair_required");
  }
  return repo.gitlabInstallationId;
}
