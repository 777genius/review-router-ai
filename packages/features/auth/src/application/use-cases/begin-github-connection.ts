import {
  GitHubConnectionFailure,
  requireSameGitHubConnectionActor,
} from "../../domain/github-connection";
import type { GitHubConnectionDependencies } from "../ports/github-connection-port";

export async function beginGitHubConnection(
  expectedRevision: number | null,
  dependencies: GitHubConnectionDependencies,
): Promise<string> {
  const current = await dependencies.principals.read();
  if (current === null) throw new GitHubConnectionFailure("sign-in-required");
  const actor = { ...current };
  const start = dependencies.oauth.begin();
  await dependencies.store.prepare({
    actor,
    configuration: dependencies.configuration,
    expectedRevision,
    start,
  });
  try {
    requireSameGitHubConnectionActor(
      actor,
      await dependencies.principals.read(),
    );
    return start.authorizationUrl;
  } catch (error) {
    await dependencies.store.cancel(start.state, actor);
    throw error;
  }
}
