import {
  runWebhookFencedDatabaseEffect,
  type FencedDelivery,
  type GitHubRepositoryWebhookEnvelope,
} from "@reviewrouter/features-github-installations";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import {
  acquireCurrentScopeGuards,
  rotateRemovedScmRepositoryIdentityEpoch,
  rotateScmRepositoryIdentityEpoch,
} from "@reviewrouter/platform-db";
import type { PrismaClient } from "@reviewrouter/platform-db";

type RepositoryVisibility = "public" | "private" | "internal";
type RepositoryWebhookBinding = Readonly<{
  id: string;
  workspaceId: string;
  installationId: string | null;
  scmRepositoryIdentityId: string | null;
  lastSyncedAt: Date | null;
  selected: boolean;
}>;
type RepositoryWebhookAuthority = Readonly<{
  claim: FencedDelivery;
  payloadHash: string;
}>;
type RepositoryWebhookMutation =
  | Readonly<{ kind: "unselect" }>
  | Readonly<{
      kind: "metadata";
      fields: Readonly<{
        owner?: string;
        name?: string;
        fullName?: string;
        defaultBranch?: string;
        visibility?: RepositoryVisibility;
        archived?: boolean;
        stargazersCount?: number;
      }>;
    }>;

export class PrismaRepositoryWebhookHandler {
  constructor(private readonly prisma: PrismaClient) {}

  async handleGitHubRepositoryWebhook(
    envelope: GitHubRepositoryWebhookEnvelope,
  ): Promise<Record<string, unknown>> {
    const handled = await this.prisma.$transaction(
      (tx) => this.applyRepositoryWebhook(tx, envelope),
      { isolationLevel: "ReadCommitted" },
    );
    return repositoryWebhookResult(
      handled,
      envelope.payload.repository.full_name,
    );
  }

  /** All repository mutations and terminal delivery share one transaction. */
  async handleFencedGitHubRepositoryWebhook(
    envelope: GitHubRepositoryWebhookEnvelope,
    claim: FencedDelivery,
  ): Promise<Record<string, unknown>> {
    if (claim.deliveryId !== envelope.deliveryId || !envelope.payloadHash)
      throw new Error("webhook_fence_identity_mismatch");
    const authority = { claim, payloadHash: envelope.payloadHash };
    return runWebhookFencedDatabaseEffect(
      this.prisma,
      claim,
      async (transaction) => {
        const delivery = await transaction.gitHubWebhookDelivery.findUnique({
          where: { deliveryId: claim.deliveryId },
          select: {
            eventName: true,
            action: true,
            installationId: true,
            payloadHash: true,
          },
        });
        if (
          delivery?.eventName !== envelope.eventName ||
          delivery.action !== envelope.payload.action ||
          delivery.installationId !==
            BigInt(envelope.payload.installation.id) ||
          delivery.payloadHash !== envelope.payloadHash
        )
          throw new Error("webhook_fence_identity_mismatch");
        const handled = await this.applyRepositoryWebhook(
          transaction,
          envelope,
          authority,
        );
        await transaction.gitHubWebhookDelivery.update({
          where: { deliveryId: claim.deliveryId },
          data: { status: "processed", processedAt: new Date() },
        });
        return repositoryWebhookResult(
          handled,
          envelope.payload.repository.full_name,
        );
      },
      "processed",
      (tx) =>
        acquireCurrentScopeGuards(tx, [{ scope: "global", mode: "exclusive" }]),
    );
  }

  private async applyRepositoryWebhook(
    tx: Prisma.TransactionClient,
    envelope: GitHubRepositoryWebhookEnvelope,
    authority?: RepositoryWebhookAuthority,
  ): Promise<{ repository: string; status: string } | null> {
    const payload = envelope.payload;
    const repository = payload.repository;
    // Fence discovery and every mutation against concurrent scope changes.
    await acquireCurrentScopeGuards(tx, [
      { scope: "global", mode: "exclusive" },
    ]);
    const existing = await tx.repositoryConnection.findUnique({
      where: { githubRepositoryId: BigInt(repository.id) },
      select: {
        id: true,
        workspaceId: true,
        installationId: true,
        defaultBranch: true,
        fullName: true,
        lastSyncedAt: true,
        selected: true,
        scmRepositoryIdentityId: true,
        installation: { select: { githubInstallationId: true } },
      },
    });

    if (!existing) return null;
    const installationChanged =
      existing.installation?.githubInstallationId !==
      BigInt(payload.installation.id);
    const syncedAt = new Date();

    if (installationChanged) {
      await fenceRepositoryAuthority(tx, {
        ...existing,
        fencedAt: syncedAt,
        authority,
      });
      return {
        repository: existing.fullName,
        status: "reconnect_reselection_required",
      };
    }

    if (payload.action === "deleted") {
      const removed = await unselectRepository(
        tx,
        existing,
        syncedAt,
        authority,
      );
      if (removed === 1 && existing.scmRepositoryIdentityId) {
        await rotateRemovedScmRepositoryIdentityEpoch(tx, {
          scmRepositoryIdentityId: existing.scmRepositoryIdentityId,
          repositoryConnectionId: existing.id,
          currentWorkspaceId: existing.workspaceId,
          removedAt: syncedAt,
        });
      }
      return { repository: existing.fullName, status: "unselected" };
    }

    if (payload.action === "transferred") {
      await fenceRepositoryAuthority(tx, {
        ...existing,
        fencedAt: syncedAt,
        authority,
      });
      return {
        repository: existing.fullName,
        status: "reconnect_reselection_required",
      };
    }
    const metadataTimestamp = parseRepositoryUpdatedAt(repository.updated_at);
    const sameSecondChange =
      metadataTimestamp &&
      existing.lastSyncedAt &&
      startOfSecond(metadataTimestamp) === startOfSecond(existing.lastSyncedAt)
        ? resolveSameSecondRepositoryChange({
            action: payload.action,
            changes: payload.changes,
            repository,
            existing,
          })
        : null;
    if (
      metadataTimestamp === null ||
      (existing.lastSyncedAt !== null &&
        startOfSecond(metadataTimestamp) < startOfSecond(existing.lastSyncedAt))
    ) {
      return { repository: existing.fullName, status: "stale_ignored" };
    }
    if (
      existing.lastSyncedAt !== null &&
      startOfSecond(metadataTimestamp) ===
        startOfSecond(existing.lastSyncedAt) &&
      sameSecondChange === null
    ) {
      if (!hasRepositoryMetadataPreimage(payload.action, payload.changes)) {
        return { repository: existing.fullName, status: "stale_ignored" };
      }
      await fenceRepositoryAuthority(tx, {
        ...existing,
        fencedAt: syncedAt,
        authority,
      });
      return {
        repository: existing.fullName,
        status: "reconnect_reselection_required",
      };
    }
    const storedTimestamp =
      existing.lastSyncedAt && metadataTimestamp < existing.lastSyncedAt
        ? existing.lastSyncedAt
        : metadataTimestamp;
    const metadataUpdate =
      sameSecondChange === "renamed"
        ? {
            owner: repository.owner.login,
            name: repository.name,
            fullName: repository.full_name,
            lastSyncedAt: storedTimestamp,
          }
        : sameSecondChange === "default_branch"
          ? {
              defaultBranch: repository.default_branch!,
              lastSyncedAt: storedTimestamp,
            }
          : {
              owner: repository.owner.login,
              name: repository.name,
              fullName: repository.full_name,
              defaultBranch:
                repository.default_branch ?? existing.defaultBranch,
              visibility: normalizeRepositoryVisibility(repository),
              archived: repository.archived,
              stargazersCount:
                repository.stargazers_count ?? repository.watchers_count ?? 0,
              lastSyncedAt: storedTimestamp,
            };
    const { lastSyncedAt, ...fields } = metadataUpdate;
    const updated = authority
      ? await applyFencedRepositoryMutation(
          tx,
          authority,
          existing,
          lastSyncedAt,
          {
            kind: "metadata",
            fields,
          },
        )
      : (
          await tx.repositoryConnection.updateMany({
            where: {
              id: existing.id,
              workspaceId: existing.workspaceId,
              installationId: existing.installationId,
              scmRepositoryIdentityId: existing.scmRepositoryIdentityId,
              lastSyncedAt: existing.lastSyncedAt,
            },
            data: metadataUpdate,
          })
        ).count;
    if (updated !== 1) {
      throw new Error("repository_webhook_binding_cas_failed");
    }
    const repositoryIdentityChanged =
      existing.fullName !== repository.full_name ||
      (repository.default_branch !== null &&
        repository.default_branch !== undefined &&
        existing.defaultBranch !== repository.default_branch);
    if (repositoryIdentityChanged && existing.scmRepositoryIdentityId) {
      await rotateScmRepositoryIdentityEpoch(tx, {
        scmRepositoryIdentityId: existing.scmRepositoryIdentityId,
        repositoryConnectionId: existing.id,
        currentWorkspaceId: existing.workspaceId,
        boundAt: storedTimestamp,
      });
    }
    return { repository: repository.full_name, status: "synced" };
  }
}

function repositoryWebhookResult(
  handled: { repository: string; status: string } | null,
  fullName: string,
): Record<string, unknown> {
  return handled
    ? { processed: true, ...handled }
    : {
        processed: false,
        ignored: true,
        reason: "repository_not_synced",
        repository: fullName,
      };
}

type SameSecondRepositoryChange = "renamed" | "default_branch";

function hasRepositoryMetadataPreimage(
  action: string,
  changes: GitHubRepositoryWebhookEnvelope["payload"]["changes"] | undefined,
): boolean {
  return (
    (action === "renamed" && changes?.repository !== undefined) ||
    (action === "edited" && changes?.default_branch !== undefined)
  );
}

function resolveSameSecondRepositoryChange(input: {
  readonly action: string;
  readonly changes:
    | GitHubRepositoryWebhookEnvelope["payload"]["changes"]
    | undefined;
  readonly repository: GitHubRepositoryWebhookEnvelope["payload"]["repository"];
  readonly existing: {
    readonly defaultBranch: string;
    readonly fullName: string;
  };
}): SameSecondRepositoryChange | null {
  if (
    input.action === "renamed" &&
    input.changes &&
    Object.keys(input.changes).length === 1 &&
    input.changes.repository &&
    Object.keys(input.changes.repository).length === 1
  ) {
    const previousName = input.changes.repository.name.from;
    return input.existing.fullName ===
      `${input.repository.owner.login}/${previousName}` &&
      input.repository.full_name ===
        `${input.repository.owner.login}/${input.repository.name}`
      ? "renamed"
      : null;
  }

  if (
    input.action === "edited" &&
    input.changes &&
    Object.keys(input.changes).length === 1 &&
    input.changes.default_branch &&
    input.existing.defaultBranch === input.changes.default_branch.from &&
    input.repository.default_branch !== null &&
    input.repository.default_branch !== undefined &&
    input.repository.default_branch !== input.existing.defaultBranch
  ) {
    return "default_branch";
  }

  // GitHub does not provide a total-order token. In the precision tie, only
  // rename and default-branch preimages are narrow enough for a safe CAS;
  // every other edited field fails closed instead of replacing newer metadata.
  return null;
}

function startOfSecond(value: Date): number {
  return Math.floor(value.getTime() / 1_000) * 1_000;
}

const repositoryUpdatedAtPattern =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-](\d{2}):(\d{2}))$/;

function parseRepositoryUpdatedAt(value: string | undefined): Date | null {
  if (value === undefined) return null;

  const match = repositoryUpdatedAtPattern.exec(value);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const offsetHour = Number(match[7] ?? 0);
  const offsetMinute = Number(match[8] ?? 0);
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > new Date(Date.UTC(year, month, 0)).getUTCDate() ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    offsetHour > 23 ||
    offsetMinute > 59
  ) {
    return null;
  }

  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp) : null;
}

async function fenceRepositoryAuthority(
  tx: Prisma.TransactionClient,
  input: RepositoryWebhookBinding &
    Readonly<{
      fencedAt: Date;
      authority: RepositoryWebhookAuthority | undefined;
    }>,
): Promise<void> {
  if (input.scmRepositoryIdentityId) {
    await rotateRemovedScmRepositoryIdentityEpoch(tx, {
      scmRepositoryIdentityId: input.scmRepositoryIdentityId,
      repositoryConnectionId: input.id,
      currentWorkspaceId: input.workspaceId,
      removedAt: input.fencedAt,
    });
  }
  const revoked = await unselectRepository(
    tx,
    input,
    input.fencedAt,
    input.authority,
  );
  if (revoked !== (input.selected ? 1 : 0)) {
    throw new Error("repository_transfer_revocation_failed");
  }
  const current = await tx.workflowProvisioning.findUnique({
    where: { repositoryId: input.id },
  });
  if (!current) return;
  const invalidated = await tx.workflowProvisioning.updateMany({
    where: {
      id: current.id,
      attemptId: current.attemptId,
      revision: current.revision,
      status: current.status,
    },
    data: {
      attemptId: randomUUID(),
      revision: { increment: 1 },
      status: "not_started",
      pullRequestUrl: null,
      pullRequestHeadSha: null,
      errorMessage: "repository_transfer_reconnect_reselection_required",
    },
  });
  if (invalidated.count !== 1) {
    throw new Error("workflow_provisioning_concurrent_transition");
  }
}

async function unselectRepository(
  tx: Prisma.TransactionClient,
  binding: RepositoryWebhookBinding,
  syncedAt: Date,
  authority: RepositoryWebhookAuthority | undefined,
): Promise<number> {
  if (authority)
    return applyFencedRepositoryMutation(tx, authority, binding, syncedAt, {
      kind: "unselect",
    });
  return (
    await tx.repositoryConnection.updateMany({
      where: { id: binding.id, selected: true },
      data: { selected: false, lastSyncedAt: syncedAt },
    })
  ).count;
}

async function applyFencedRepositoryMutation(
  tx: Prisma.TransactionClient,
  authority: RepositoryWebhookAuthority,
  binding: RepositoryWebhookBinding,
  syncedAt: Date,
  mutation: RepositoryWebhookMutation,
): Promise<number> {
  const { claim, payloadHash } = authority;
  // ISO strings carry UTC wall-clock components into timestamp-without-zone
  // columns even when the database session has a non-UTC timezone.
  const [result] = await tx.$queryRaw<Array<{ affected: number }>>`
    SELECT rr_repository_webhook_apply(
      ${claim.deliveryId}::text, ${claim.ownerHash}::text, ${claim.appIdentityHash}::text,
      ${claim.generation}::bigint, ${payloadHash}::text,
      ${binding.id}::text, ${binding.workspaceId}::text, ${binding.installationId}::text,
      ${binding.scmRepositoryIdentityId}::text,
      ${binding.lastSyncedAt?.toISOString() ?? null}::timestamp without time zone,
      ${binding.selected}::boolean, ${syncedAt.toISOString()}::timestamp without time zone,
      ${JSON.stringify(mutation)}::jsonb
    ) AS affected
  `;
  if (result?.affected !== 0 && result?.affected !== 1)
    throw new Error("repository_webhook_binding_cas_failed");
  return result.affected;
}

function normalizeRepositoryVisibility(repository: {
  readonly visibility?: string | undefined;
  readonly private?: boolean | undefined;
}): RepositoryVisibility {
  if (repository.visibility === "internal") return "internal";
  if (repository.private) return "private";
  return "public";
}
