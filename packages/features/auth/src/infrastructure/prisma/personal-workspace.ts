import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { WorkspaceMembership } from "../../application/ports/workspace-membership-repository-port";

/** Called inside the owning login transaction; never grants installation access. */
export async function ensurePersonalWorkspaceOwner(
  transaction: Prisma.TransactionClient,
  owner: {
    readonly userId: string;
    readonly githubLogin: string | null;
    readonly name?: string;
  },
): Promise<WorkspaceMembership> {
  const users = await transaction.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "User" WHERE "id" = ${owner.userId} FOR UPDATE
  `;
  if (users.length !== 1) {
    throw new Error("personal_workspace_user_not_found");
  }
  const existing = await transaction.workspace.findUnique({
    where: { personalOwnerUserId: owner.userId },
  });
  const workspace = existing
    ? owner.name === undefined
      ? existing
      : await transaction.workspace.update({
          where: { id: existing.id },
          data: { name: owner.name },
        })
    : await transaction.workspace.create({
        data: {
          personalOwnerUserId: owner.userId,
          slug: "personal-" + randomUUID(),
          name: owner.name ?? "Personal workspace",
        },
      });
  const member = await transaction.workspaceMember.upsert({
    where: {
      workspaceId_userId: {
        workspaceId: workspace.id,
        userId: owner.userId,
      },
    },
    // A later login never upgrades a previously restricted membership.
    update: {},
    create: {
      workspaceId: workspace.id,
      userId: owner.userId,
      githubLogin: owner.githubLogin,
      role: "owner",
    },
  });
  return {
    workspaceId: workspace.id,
    workspaceSlug: workspace.slug,
    role: member.role,
    source: "personal",
  };
}
