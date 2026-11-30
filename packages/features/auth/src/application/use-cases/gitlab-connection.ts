import { snapshotGitLabActor } from "../../domain/gitlab-connection-snapshots";
import { gitLabResume } from "../../domain/gitlab-connection-policy";
import {
  GitLabConnectionFailure,
  requireSameGitLabConnectionActor,
  type GitLabConnectionActor,
  type GitLabConnectionLease,
  type GitLabConnectionPurpose,
  type GitLabResumeContext,
} from "../../domain/gitlab-connection";
import type { GitLabConnectionDependencies } from "../ports/gitlab-connection-port";

async function actorFor(
  dependencies: GitLabConnectionDependencies,
): Promise<GitLabConnectionActor> {
  const actor = await dependencies.principals.read();
  if (
    actor === null ||
    !actor.valid() ||
    actor.sessionExpiresAt.getTime() <= Date.now()
  )
    throw new GitLabConnectionFailure("sign-in-required");
  return snapshotGitLabActor(actor);
}

export async function beginGitLabConnection(
  input: {
    readonly purpose: GitLabConnectionPurpose;
    readonly expectedRevision: number | null;
    readonly resume: GitLabResumeContext;
  },
  dependencies: GitLabConnectionDependencies,
): Promise<string> {
  const resume = gitLabResume(
    input.resume,
    dependencies.configuration,
    input.purpose,
  );
  const purpose = input.purpose,
    expectedRevision = input.expectedRevision;
  const actor = await actorFor(dependencies);
  await dependencies.authorizeResume(actor, resume);
  const start = dependencies.oauth.begin(purpose);
  await dependencies.store.prepare({
    purpose,
    expectedRevision,
    resume,
    actor,
    start,
  });
  try {
    await dependencies.authorizeResume(actor, resume);
    requireSameGitLabConnectionActor(
      actor,
      await dependencies.principals.read(),
    );
    return start.authorizationUrl;
  } catch (error) {
    await dependencies.store.cancel(actor, start.state).catch(() => undefined);
    throw error;
  }
}

/** One claimed code, one exchange attempt, then explicit local account confirmation. */
export async function completeGitLabConnection(
  input: {
    readonly state: string;
    readonly code?: string;
    readonly issuer?: string;
    readonly declined: boolean;
  },
  dependencies: GitLabConnectionDependencies,
): Promise<{
  readonly confirm: boolean;
  readonly resume: GitLabResumeContext;
}> {
  const { state, code, issuer, declined } = input;
  const actor = await actorFor(dependencies);
  const claim = await dependencies.store.claim(actor, state);
  try {
    await dependencies.authorizeResume(actor, claim.resume);
    requireSameGitLabConnectionActor(
      actor,
      await dependencies.principals.read(),
    );
    if (declined) {
      await dependencies.store.cancel(actor, state);
      return { confirm: false, resume: claim.resume };
    }
    if (code === undefined)
      throw new GitLabConnectionFailure("provider-invalid");
    const grant = await dependencies.oauth.exchange({
      state: state,
      code: code,
      ...(issuer === undefined ? {} : { issuer: issuer }),
      claim,
    });
    requireSameGitLabConnectionActor(
      actor,
      await dependencies.principals.read(),
    );
    await dependencies.authorizeResume(actor, claim.resume);
    await dependencies.store.stage(claim, grant);
    requireSameGitLabConnectionActor(
      actor,
      await dependencies.principals.read(),
    );
    return { confirm: true, resume: claim.resume };
  } catch (error) {
    await dependencies.store.cancel(actor, state).catch(() => undefined);
    throw error;
  }
}

export async function confirmGitLabConnection(
  state: string,
  dependencies: GitLabConnectionDependencies,
): Promise<GitLabResumeContext> {
  const actor = await actorFor(dependencies);
  try {
    const confirmation = await dependencies.store.confirmation(actor, state);
    await dependencies.authorizeResume(actor, confirmation.resume);
    requireSameGitLabConnectionActor(
      actor,
      await dependencies.principals.read(),
    );
    const resume = await dependencies.store.confirm(actor, state);
    requireSameGitLabConnectionActor(
      actor,
      await dependencies.principals.read(),
    );
    return resume;
  } catch (error) {
    await dependencies.store.cancel(actor, state).catch(() => undefined);
    throw error;
  }
}

export async function cancelGitLabConnection(
  state: string,
  dependencies: GitLabConnectionDependencies,
): Promise<GitLabResumeContext> {
  const actor = await actorFor(dependencies);
  const confirmation = await dependencies.store.confirmation(actor, state);
  await dependencies.store.cancel(actor, state);
  requireSameGitLabConnectionActor(actor, await dependencies.principals.read());
  return confirmation.resume;
}

export async function disconnectGitLabConnection(
  expectedRevision: number | null,
  dependencies: GitLabConnectionDependencies,
): Promise<void> {
  const actor = await actorFor(dependencies);
  await dependencies.store.disconnect(actor, expectedRevision);
  requireSameGitLabConnectionActor(actor, await dependencies.principals.read());
}

/** A live caller owns each request; inventory grants are not tied to an old login. */
export async function withGitLabConnection<Value>(
  purpose: GitLabConnectionPurpose,
  resume: GitLabResumeContext,
  dependencies: GitLabConnectionDependencies,
  work: (
    lease: GitLabConnectionLease,
    actor: GitLabConnectionActor,
    assertCurrent: () => Promise<void>,
  ) => Promise<Value>,
): Promise<Value> {
  resume = gitLabResume(resume, dependencies.configuration, purpose);
  const actor = await actorFor(dependencies);
  await dependencies.authorizeResume(actor, resume);
  let selected = await dependencies.store.lease(actor, purpose, resume);
  if ("refreshToken" in selected) {
    const claim = selected;
    try {
      requireSameGitLabConnectionActor(
        actor,
        await dependencies.principals.read(),
      );
      const grant = await dependencies.oauth.refresh(claim);
      requireSameGitLabConnectionActor(
        actor,
        await dependencies.principals.read(),
      );
      await dependencies.store.commitRefresh(actor, claim, grant);
    } catch (error) {
      await dependencies.store.failRefresh(claim).catch(() => undefined);
      throw error;
    }
    selected = await dependencies.store.lease(actor, purpose, resume);
    if ("refreshToken" in selected) {
      await dependencies.store.failRefresh(selected);
      throw new GitLabConnectionFailure("reconnect-required");
    }
  }
  const lease = selected;
  const assertCurrent = async () => {
    requireSameGitLabConnectionActor(
      actor,
      await dependencies.principals.read(),
    );
    await dependencies.authorizeResume(actor, resume);
    await dependencies.store.assertLease(actor, lease);
    requireSameGitLabConnectionActor(
      actor,
      await dependencies.principals.read(),
    );
  };
  let outcome: { ok: true; value: Value } | { ok: false; error: unknown };
  try {
    await assertCurrent();
    const value = await work(lease, actor, assertCurrent);
    await assertCurrent();
    outcome = { ok: true, value };
  } catch (error) {
    outcome = { ok: false, error };
  }
  try {
    await dependencies.store.finishSetup(actor, lease);
  } catch (error) {
    if (outcome.ok) outcome = { ok: false, error };
  }
  if (!outcome.ok) throw outcome.error;
  return outcome.value;
}
