import type { App } from "@octokit/app";
import type { PrismaClient, RepositoryConnection } from "@prisma/client";

/** The feature needs read identity, existing repository authority, and App transport. */
export interface PrMonitorHost {
  getPrisma(): PrismaClient;
  getSignedInActor(options: {
    readonly readOnly: true;
    readonly prisma: PrismaClient;
  }): Promise<{
    readonly userId: string;
    readonly sourceProvider: "github" | "gitlab" | null;
    readonly externalUserId: string | null;
    /** Private server-side session/binding identity, never serialized to the browser. */
    readonly authorityKey?: string;
    readonly githubUserId: string | null;
  } | null>;
  loadRepository(input: {
    readonly prisma: PrismaClient;
    readonly workspaceId: string;
    readonly repositoryId: string;
  }): Promise<
    Pick<
      RepositoryConnection,
      "id" | "owner" | "name" | "selected" | "archived"
    > & {
      readonly githubRepositoryId: bigint;
      readonly installation: {
        readonly status: string;
        readonly githubInstallationId: bigint;
      };
    }
  >;
  createInstallationOctokit(
    installationId: string,
    repositoryRead: {
      readonly repositoryId: string;
      readonly signal: AbortSignal;
    },
  ): Promise<
    Pick<Awaited<ReturnType<App["getInstallationOctokit"]>>, "request">
  >;
}

export type PrMonitorAccessHost = Pick<
  PrMonitorHost,
  "getPrisma" | "getSignedInActor" | "loadRepository"
>;
