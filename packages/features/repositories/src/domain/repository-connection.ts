export type RepositoryVisibility = "public" | "private" | "internal";

type RepositoryMetadata = {
  readonly owner: string;
  readonly name: string;
  readonly fullName: string;
  readonly defaultBranch: string;
  readonly visibility: RepositoryVisibility;
  readonly archived: boolean;
  readonly stargazersCount: number;
};

export type GitHubRepositorySnapshot = RepositoryMetadata & {
  readonly githubRepositoryId: string;
};

type WorkspaceRepositorySnapshot = RepositoryMetadata & {
  readonly id: string;
  readonly workspaceId: string;
  readonly installationId?: string | null;
  readonly externalRepositoryId: string;
  readonly sourceBaseUrl: string;
  readonly selected: boolean;
  readonly reviewsPaused?: boolean;
  readonly reviewPauseRevision?: string;
  readonly setupStatus:
    | "not_configured"
    | "setup_pr_open"
    | "configured"
    | "needs_attention";
  readonly lastSyncedAt: Date | null;
};

/** Workspace reads retain SCM identity without fabricating a GitHub ID. */
export type RepositoryConnectionSummary = WorkspaceRepositorySnapshot &
  (
    | {
        readonly provider: "github";
        readonly githubRepositoryId: string;
      }
    | {
        readonly provider: "gitlab";
        readonly githubRepositoryId?: never;
        readonly gitlabInstallationId?: string | null;
      }
  );

export type RepositorySyncResult = {
  readonly installationId: string;
  readonly seen: number;
  readonly upserted: number;
  readonly unselected: number;
  readonly skippedDueToLimit: number;
};
