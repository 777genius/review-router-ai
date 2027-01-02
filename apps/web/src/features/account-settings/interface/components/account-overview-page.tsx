import { scmProviderCapability } from "@reviewrouter/shared/scm";
import { Badge, LinkButton } from "@reviewrouter/ui";
import {
  getDashboardMutationStatus,
  getDashboardSignedInActor,
} from "../../../workspace-access/server";
import { webAuth } from "../../../auth/server";
import { GitHubAccountAvatar } from "../../../site-chrome/ui";
import { describeSourceFacts } from "../../../source-connections/public";
import { describeAccountSourceStatus } from "../../application/account-source-status";
import { loadAccountSources } from "../../server";
import { providerLabels } from "./provider-labels";
import {
  AccountPageHeader,
  AccountRow,
  AccountRows,
} from "./account-primitives";

export async function AccountOverviewPage(): Promise<React.ReactElement | null> {
  const [actor, status] = await Promise.all([
    getDashboardSignedInActor({ readOnly: true }),
    getDashboardMutationStatus(),
  ]);
  if (actor === null) return null;
  const { facts, githubConnection } = await loadAccountSources(actor.userId);
  const now = new Date();
  const provider = status.sourceProvider
    ? providerLabels[status.sourceProvider]
    : null;
  const identityManaged = webAuth.publicConfiguration().kind === "central";
  return (
    <>
      <AccountPageHeader
        title="Account"
        description="Who you are, how you sign in and which sources ReviewRouter reads repositories from."
      />
      <div className="flex items-center gap-4">
        <GitHubAccountAvatar
          avatarUrl={status.sourceAvatarUrl}
          login={status.sourceLogin ?? "you"}
          size="md"
        />
        <div className="min-w-0">
          <p className="text-lg font-semibold text-cyan-50 [overflow-wrap:anywhere]">
            {status.sourceLogin ?? "Signed in"}
          </p>
          {provider ? (
            <p className="text-sm text-slate-300">Signed in with {provider}</p>
          ) : null}
        </div>
      </div>
      <section aria-labelledby="account-summary" className="space-y-4">
        <h3
          id="account-summary"
          className="font-mono text-xs font-semibold uppercase tracking-[0.18em] text-slate-400"
        >
          At a glance
        </h3>
        <AccountRows>
          {identityManaged ? (
            <AccountRow
              title="Sign-in & security"
              description="Add GitHub or GitLab as another way in, review your credentials and see signed-in devices."
              action={
                <LinkButton
                  href="/account/security"
                  variant="outline"
                  size="sm"
                >
                  Open
                </LinkButton>
              }
            />
          ) : null}
          {facts.map((entry) => {
            const state = describeAccountSourceStatus(
              entry,
              scmProviderCapability(entry.provider, "githubInstallationSecrets")
                ? githubConnection.state
                : null,
            );
            return (
              <AccountRow
                key={entry.provider}
                title={providerLabels[entry.provider]}
                badge={
                  <Badge size="xs" tone={state.tone}>
                    {state.label}
                  </Badge>
                }
                description={describeSourceFacts(entry, now)}
                action={
                  <LinkButton
                    href={`/account/repositories#${entry.provider}`}
                    variant="outline"
                    size="sm"
                  >
                    Manage
                  </LinkButton>
                }
              />
            );
          })}
        </AccountRows>
      </section>
    </>
  );
}
