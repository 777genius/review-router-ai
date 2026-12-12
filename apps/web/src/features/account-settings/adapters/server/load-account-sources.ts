import { PrismaGitHubConnectionStore } from "@reviewrouter/features-auth/github-connection";
import { resolveGitHubUserAuthorizationAppSlug } from "@reviewrouter/features-auth";
import { getPrisma } from "../../../../platform/database/prisma";
import { loadAccountSourceFacts } from "../../../source-connections/server";
import type { AccountSourceFacts } from "../../../source-connections/public";

export type AccountSources = {
  readonly facts: readonly AccountSourceFacts[];
  readonly githubConnection: Awaited<
    ReturnType<PrismaGitHubConnectionStore["read"]>
  >;
};

/** Stored inventory and the person's own GitHub consent; no provider calls. */
export async function loadAccountSources(
  userId: string,
): Promise<AccountSources> {
  const [facts, githubConnection] = await Promise.all([
    loadAccountSourceFacts(userId),
    new PrismaGitHubConnectionStore(getPrisma()).read(
      userId,
      resolveGitHubUserAuthorizationAppSlug(),
    ),
  ]);
  return { facts, githubConnection };
}
