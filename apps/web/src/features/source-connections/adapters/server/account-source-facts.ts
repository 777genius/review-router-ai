import { getPrisma } from "../../../../platform/database/prisma";
import type {
  AccountSourceFacts,
  AccountSourceProvider,
} from "../../application/account-source-summary";

/**
 * Per-provider repository facts for the workspaces this person belongs to.
 * It reads stored inventory only; it never calls GitHub or GitLab.
 */
export async function loadAccountSourceFacts(
  userId: string,
): Promise<readonly AccountSourceFacts[]> {
  const prisma = getPrisma();
  const workspace = { members: { some: { userId } } };
  const [repositories, githubInstallations, gitlabInstallations] =
    await Promise.all([
      prisma.repositoryConnection.groupBy({
        by: ["provider"],
        where: { selected: true, archived: false, workspace },
        _count: { _all: true },
        _max: { lastSyncedAt: true },
      }),
      prisma.gitHubInstallation.groupBy({
        by: ["status"],
        where: { workspace, status: { not: "removed" } },
        _count: { _all: true },
      }),
      prisma.gitLabInstallation.groupBy({
        by: ["status"],
        where: { workspace, status: { not: "removed" } },
        _count: { _all: true },
      }),
    ]);
  const installationFacts = (
    rows: readonly { status: string; _count: { _all: number } }[],
  ) => ({
    installations: rows.reduce((sum, row) => sum + row._count._all, 0),
    needingAttention: rows
      .filter((row) => !["active", "pending"].includes(row.status))
      .reduce((sum, row) => sum + row._count._all, 0),
  });
  const providers: readonly [
    AccountSourceProvider,
    ReturnType<typeof installationFacts>,
  ][] = [
    ["github", installationFacts(githubInstallations)],
    ["gitlab", installationFacts(gitlabInstallations)],
  ];
  return providers.map(([provider, installations]) => {
    const row = repositories.find((entry) => entry.provider === provider);
    return {
      provider,
      repositories: row?._count._all ?? 0,
      lastSyncedAt: row?._max.lastSyncedAt ?? null,
      ...installations,
    };
  });
}
