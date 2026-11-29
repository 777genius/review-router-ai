import {
  GitHubConnectionFailure,
  requireSameGitHubConnectionActor,
  type GitHubConnectionActor,
} from "../../domain/github-connection";
import type { GitHubConnectionDependencies } from "../ports/github-connection-port";

export async function disconnectGitHubConnection(
  expectedRevision: number | null,
  dependencies: GitHubConnectionDependencies,
): Promise<GitHubConnectionActor> {
  const current = await dependencies.principals.read();
  if (current === null) throw new GitHubConnectionFailure("sign-in-required");
  const actor = { ...current };
  requireSameGitHubConnectionActor(actor, await dependencies.principals.read());
  await dependencies.store.disconnect({
    actor,
    appSlug: dependencies.configuration.appSlug,
    expectedRevision,
  });
  requireSameGitHubConnectionActor(actor, await dependencies.principals.read());
  return actor;
}
