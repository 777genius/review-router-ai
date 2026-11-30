import {
  requireSameGitLabConnectionActor,
  type GitLabConnectionStatus,
  type GitLabConsentConfirmation,
  type GitLabResumeContext,
} from "@reviewrouter/features-auth/gitlab-connection";
import {
  gitLabConnectionPageDependencies,
  gitLabProductConfiguration,
} from "./gitlab-connection";

export interface GitLabConnectionView {
  readonly configured: boolean;
  readonly providerInstance: string | null;
  readonly inventory: GitLabConnectionStatus | null;
  readonly setup: GitLabConnectionStatus | null;
  readonly confirmation: GitLabConsentConfirmation | null;
  readonly resume: GitLabResumeContext | null;
  readonly consent: string | null;
  readonly unavailable: boolean;
}

export async function loadGitLabConnectionView(
  consent?: string,
): Promise<GitLabConnectionView> {
  const selected = gitLabProductConfiguration();
  const empty: GitLabConnectionView = {
    configured: selected !== null,
    providerInstance: selected?.configuration.providerInstance ?? null,
    inventory: null,
    setup: null,
    confirmation: null,
    resume: null,
    consent: null,
    unavailable: false,
  };
  if (selected === null) return empty;
  try {
    const dependencies = await gitLabConnectionPageDependencies();
    const actor = await dependencies.principals.read();
    if (actor === null) return { ...empty, unavailable: true };
    const [inventory, setup] = await Promise.all([
      dependencies.store.read(actor, "inventory"),
      dependencies.store.read(actor, "setup"),
    ]);
    let confirmation: GitLabConsentConfirmation | null = null;
    let resume: GitLabResumeContext | null = null;
    let accepted: string | null = null;
    if (consent !== undefined && /^[A-Za-z0-9_-]{43}$/u.test(consent)) {
      try {
        confirmation = await dependencies.store.confirmation(actor, consent);
        resume = confirmation.resume;
        accepted = consent;
      } catch {
        try {
          resume = await dependencies.store.resume(actor, consent);
          accepted = consent;
        } catch {
          /* An expired continuation grants no metadata or credential access. */
        }
      }
    }
    if (resume !== null) await dependencies.authorizeResume(actor, resume);
    requireSameGitLabConnectionActor(
      actor,
      await dependencies.principals.read(),
    );
    return {
      ...empty,
      inventory,
      setup,
      confirmation,
      resume,
      consent: accepted,
    };
  } catch {
    return { ...empty, unavailable: true };
  }
}
