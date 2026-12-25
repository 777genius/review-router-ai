import { PrismaGitHubConnectionStore } from "@reviewrouter/features-auth/github-connection";
import { resolveGitHubUserAuthorizationAppSlug } from "@reviewrouter/features-auth";
import { getPrisma } from "../../../../platform/database/prisma";
import {
  loadAccountSourceFacts,
  readGitLabAccountConnection,
} from "../../../source-connections/server";
import type { AccountSourceFacts } from "../../../source-connections/public";

export type AccountSources = {
  readonly facts: readonly AccountSourceFacts[];
  readonly githubConnection: Awaited<
    ReturnType<PrismaGitHubConnectionStore["read"]>
  >;
  readonly gitlabConnection: Awaited<
    ReturnType<typeof readGitLabAccountConnection>
  >;
};

/** Stored inventory and personal SCM consent; no provider calls. */
export async function loadAccountSources(
  userId: string,
): Promise<AccountSources> {
  const [facts, githubConnection, gitlabConnection] = await Promise.all([
    loadAccountSourceFacts(userId),
    new PrismaGitHubConnectionStore(getPrisma()).read(
      userId,
      resolveGitHubUserAuthorizationAppSlug(),
    ),
    readGitLabAccountConnection(userId),
  ]);
  return { facts, githubConnection, gitlabConnection };
}
