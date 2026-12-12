import { Badge, Card, LinkButton } from "@reviewrouter/ui";
import { PrismaGitHubConnectionStore } from "@reviewrouter/features-auth/github-connection";
import { resolveGitHubUserAuthorizationAppSlug } from "@reviewrouter/features-auth";
import {
  getDashboardMutationStatus,
  getDashboardSignedInActor,
} from "../../../workspace-access/server";
import { webAuth } from "../../../auth/server";
import { getPrisma } from "../../../../platform/database/prisma";
import { loadAccountSourceFacts } from "../../server";
import {
  describeSourceFacts,
  type AccountSourceFacts,
  type AccountSourceProvider,
} from "../../application/account-source-summary";

const providerLabels: Readonly<Record<AccountSourceProvider, string>> = {
  github: "GitHub",
  gitlab: "GitLab",
};

export async function AccountPage(): Promise<React.ReactElement> {
  const [actor, status] = await Promise.all([
    getDashboardSignedInActor({ readOnly: true }),
    getDashboardMutationStatus(),
  ]);
  if (actor === null) {
    return (
      <AccountShell>
        <Card className="space-y-4">
          <p>Sign in to manage your account.</p>
          <LinkButton href="/auth/signin?callbackUrl=%2Faccount">
            Sign in
          </LinkButton>
        </Card>
      </AccountShell>
    );
  }
  const configuration = webAuth.publicConfiguration();
  const [facts, githubConnection] = await Promise.all([
    loadAccountSourceFacts(actor.userId),
    new PrismaGitHubConnectionStore(getPrisma()).read(
      actor.userId,
      resolveGitHubUserAuthorizationAppSlug(),
    ),
  ]);
  const now = new Date();
  const signedInWith = status.sourceProvider
    ? providerLabels[status.sourceProvider]
    : null;
  return (
    <AccountShell>
      {configuration.kind === "central" ? (
        <Card className="space-y-4">
          <div className="space-y-2">
            <h2 className="text-xl font-semibold text-cyan-50">
              Sign-in methods
            </h2>
            <p className="text-sm leading-6 text-slate-300 [overflow-wrap:anywhere]">
              {signedInWith && status.sourceLogin
                ? `You are signed in with ${signedInWith} as ${status.sourceLogin}. `
                : ""}
              Add GitHub or GitLab to sign in with either one and still reach
              this account. This only changes how you sign in; repositories are
              connected below.
            </p>
          </div>
          <LinkButton href={configuration.loginMethodsUrl} variant="outline">
            Manage sign-in methods
          </LinkButton>
          <p className="text-sm leading-6 text-slate-400">
            Sign-in methods open on the shared Identity page. Use your browser's
            back button to return here.
          </p>
        </Card>
      ) : null}
      <Card className="space-y-5">
        <div className="space-y-2">
          <h2 className="text-xl font-semibold text-cyan-50">
            Repository connections
          </h2>
          <p className="text-sm leading-6 text-slate-300">
            The sources ReviewRouter reads repositories from. Connecting a
            source is a separate choice from signing in.
          </p>
        </div>
        <ul className="divide-y divide-cyan-200/10">
          {facts.map((entry) => (
            <SourceRow
              key={entry.provider}
              facts={entry}
              now={now}
              connection={
                entry.provider === "github" ? githubConnection.state : null
              }
            />
          ))}
        </ul>
      </Card>
    </AccountShell>
  );
}

function AccountShell({
  children,
}: {
  readonly children: React.ReactNode;
}): React.ReactElement {
  return (
    <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
      <header className="space-y-3">
        <h1 className="text-3xl font-semibold text-cyan-50">Account</h1>
        <p className="max-w-prose text-sm leading-6 text-slate-300">
          How you sign in, and which sources ReviewRouter can read repositories
          from.
        </p>
      </header>
      {children}
    </main>
  );
}

function SourceRow({
  facts,
  now,
  connection,
}: {
  readonly facts: AccountSourceFacts;
  readonly now: Date;
  readonly connection: string | null;
}): React.ReactElement {
  const label = providerLabels[facts.provider];
  const attention =
    facts.needingAttention > 0 ||
    connection === "reconnect-required" ||
    connection === "conflict";
  const connected = facts.installations > 0 || connection === "connected";
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0 last:pb-0">
      <div className="min-w-0 space-y-1">
        <div className="flex items-center gap-2">
          <h3 className="font-semibold text-cyan-50">{label}</h3>
          <Badge
            size="xs"
            tone={attention ? "warning" : connected ? "success" : "neutral"}
          >
            {attention
              ? "Needs attention"
              : connected
                ? "Connected"
                : "Not connected"}
          </Badge>
        </div>
        <p className="text-sm leading-6 text-slate-300">
          {describeSourceFacts(facts, now)}
        </p>
      </div>
      <LinkButton
        href={facts.provider === "github" ? "/connections" : "/setup/gitlab"}
        variant="outline"
        size="sm"
      >
        {facts.provider === "github"
          ? "Manage GitHub"
          : connected
            ? "Add GitLab group"
            : "Connect GitLab"}
      </LinkButton>
    </li>
  );
}
