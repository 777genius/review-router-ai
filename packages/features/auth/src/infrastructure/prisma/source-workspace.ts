import type { Prisma } from "@prisma/client";

/**
 * One workspace per source account (GitHub account, GitLab root namespace).
 * Holds no provider rules; the caller owns the transaction.
 */
export async function ensureSourceWorkspace(
  tx: Pick<Prisma.TransactionClient, "workspace">,
  source: {
    /** A workspace the source is already bound to; only its name is refreshed. */
    readonly knownWorkspaceId?: string | undefined;
    readonly slug: string;
    readonly name: string;
  },
): Promise<{ readonly workspaceId: string; readonly created: boolean }> {
  if (source.knownWorkspaceId) {
    await tx.workspace.update({
      where: { id: source.knownWorkspaceId },
      data: { name: source.name },
    });
    return { workspaceId: source.knownWorkspaceId, created: false };
  }
  // ON CONFLICT DO NOTHING keeps `created` truthful for parallel requests.
  const inserted = await tx.workspace.createMany({
    data: [{ slug: source.slug, name: source.name }],
    skipDuplicates: true,
  });
  const workspace = await tx.workspace.update({
    where: { slug: source.slug },
    data: { name: source.name },
    select: { id: true },
  });
  return { workspaceId: workspace.id, created: inserted.count === 1 };
}

/** Enrolls an owner, but never widens an existing membership. */
export async function ensureWorkspaceOwner(
  tx: {
    readonly workspaceMember: {
      upsert(
        args: Pick<
          Prisma.WorkspaceMemberUpsertArgs,
          "where" | "create" | "update"
        >,
      ): Promise<{ readonly role: "owner" | "admin" | "member" }>;
    };
  },
  owner: {
    readonly workspaceId: string;
    readonly userId: string;
    readonly githubLogin: string | null;
  },
): Promise<"owner" | "admin" | "member"> {
  const member = await tx.workspaceMember.upsert({
    where: {
      workspaceId_userId: {
        workspaceId: owner.workspaceId,
        userId: owner.userId,
      },
    },
    update: {},
    create: {
      workspaceId: owner.workspaceId,
      userId: owner.userId,
      githubLogin: owner.githubLogin,
      role: "owner",
    },
  });
  return member.role;
}
