export type GitLabProject = {
  readonly projectId: string;
  readonly fullName: string;
  readonly name: string;
  readonly defaultBranch: string | null;
  readonly webUrl: string | null;
  readonly visibility?: "public" | "internal" | "private" | undefined;
  readonly archived: boolean;
};

export type DiscoveryResult = {
  readonly source: {
    readonly inputPath: string;
    readonly resolvedKind: "group" | "project";
    readonly baseUrl: string;
    readonly parentGroupPath: string | null;
  };
  readonly projects: readonly GitLabProject[];
};

export type InstallResult = {
  readonly installationId: string;
  readonly namespacePath: string;
  readonly requested: number;
  readonly succeeded: number;
  readonly failed: number;
  readonly setupMergeRequests: readonly {
    readonly projectId: string;
    readonly mergeRequestUrl: string;
  }[];
};

export type CodexCommandResult = {
  readonly command: string;
  readonly secretName: "CODEX_AUTH_JSON";
  readonly sendsSecretToReviewRouter: false;
  readonly targetLabel: string;
};

