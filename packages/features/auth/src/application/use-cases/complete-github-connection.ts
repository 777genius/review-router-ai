import {
  GitHubConnectionFailure,
  requireSameGitHubConnectionActor,
  type GitHubConnectionActor,
} from "../../domain/github-connection";
import type { GitHubConnectionDependencies } from "../ports/github-connection-port";

export async function completeGitHubConnection(
  input: {
    readonly state: string;
    readonly result:
      | {
          readonly kind: "code";
          readonly code: string;
          readonly issuer?: string;
        }
      | { readonly kind: "declined" }
      | { readonly kind: "failed" };
  },
  dependencies: GitHubConnectionDependencies,
): Promise<{
  readonly outcome: "connected" | "declined";
  readonly actor: GitHubConnectionActor;
}> {
  const state = input.state,
    result = { ...input.result };
  const current = await dependencies.principals.read();
  if (current === null) throw new GitHubConnectionFailure("sign-in-required");
  const actor = { ...current };
  // A callback is consumed before any one-use external code is exchanged.
  const claim = await dependencies.store.claim({
    actor,
    configuration: dependencies.configuration,
    state,
  });
  try {
    requireSameGitHubConnectionActor(
      actor,
      await dependencies.principals.read(),
    );
    if (result.kind === "declined") {
      await dependencies.store.cancel(state, actor);
      requireSameGitHubConnectionActor(
        actor,
        await dependencies.principals.read(),
      );
      return { outcome: "declined", actor };
    }
    if (result.kind === "failed")
      throw new GitHubConnectionFailure("provider-unavailable");
    const grant = await dependencies.oauth.exchange({
      state,
      code: result.code,
      ...(result.issuer === undefined ? {} : { issuer: result.issuer }),
      claim,
    });
    requireSameGitHubConnectionActor(
      actor,
      await dependencies.principals.read(),
    );
    await dependencies.store.complete(claim, grant);
    // The result cannot be delivered as another browser session's success.
    requireSameGitHubConnectionActor(
      actor,
      await dependencies.principals.read(),
    );
    return { outcome: "connected", actor };
  } catch (error) {
    await dependencies.store.cancel(state, actor);
    throw error;
  }
}
