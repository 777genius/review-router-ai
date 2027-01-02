import { notFound, redirect } from "next/navigation";
import { GitLabPersonalAppForm } from "./gitlab-personal-app-form";
import {
  GitLabInstanceError,
  gitLabInstanceId,
  parseUserGitLabBaseUrl,
} from "@reviewrouter/features-gitlab-integration";
import { Button, CodeBlock, LinkButton, TextField } from "@reviewrouter/ui";
import {
  GitLabBasicSetup,
  gitLabInstanceSetupHref,
} from "./gitlab-basic-setup";
import {
  gitLabPrivilegedRunnerWarning,
  gitLabRunnerWarning,
} from "./gitlab-runner-warnings";
import { GitLabRunnerGuide } from "./gitlab-runner-guide";
import { FormSubmitButton } from "../../../../../dashboard-mutations/ui";
import {
  gitLabInstanceCallbackUrl,
  gitLabInstancesConfiguration,
  listGitLabInstanceApps,
  listGitLabInstanceConnections,
  type GitLabInstanceConnection,
} from "../../../../server";
import { getDashboardSignedInActor } from "../../../../../workspace-access/server";
import { getPrisma } from "../../../../../../platform/database/prisma";

const notices: Readonly<Record<string, string>> = {
  saved:
    "Application saved. Revoke the temporary token if you used one. Now authorize with the same GitLab account below.",
  registration_existing:
    "An approved application is already available. Authorize it below; no new application was created.",
  registration_unknown:
    "Registration may still be running or GitLab may have created the application. Do not create another. Check your applications below.",
  registration_refused:
    "GitLab refused registration. Correct the token or register an approved application manually.",
  registration_token_invalid:
    "Use a classic personal access token with api scope and an expiry date from a human account. Group, project, service account and fine-grained tokens cannot be used here.",
  registration_manual_required:
    "Check your applications in GitLab. If the application exists, restore its Application ID and Secret using the manual form below. Its secret is not returned by the application list.",
  registration_absent:
    "No matching application was found. The original request could still complete; another automatic registration remains blocked. Check GitLab and use manual recovery.",
  connected: "GitLab account connected.",
  declined: "GitLab consent was cancelled. Nothing changed.",
  disconnected: "Account access to this GitLab is disconnected.",
  "sign-in": "Sign in again before changing your GitLab connection.",
  conflict: "The GitLab account conflicts with an existing owner.",
  expired: "This connection request expired or was replaced. Start again.",
  "reconnect-required": "Authorize again to renew access.",
  busy: "GitLab access is being renewed. Try again.",
  gitlab_instance_version_unsupported:
    "This GitLab is older than 19.0, so OAuth cannot be used. Use Basic setup.",
  gitlab_instance_url_invalid:
    "Enter the https address of your GitLab, without a path or port, for example https://gitlab.example.com.",
  gitlab_instance_is_gitlab_com:
    "GitLab.com needs no registration. Connect it from the repositories page.",
  gitlab_instance_unreachable:
    "ReviewRouter could not reach this address. It must be public on port 443.",
  gitlab_instance_tls_invalid:
    "The certificate of this address is not trusted. Use a certificate from a public authority.",
  gitlab_instance_redirect:
    "This address redirects. Enter the final address of your GitLab.",
  gitlab_instance_not_gitlab: "This address did not answer like GitLab.",
  gitlab_issuer_unsupported:
    "Your GitLab issues ID tokens for a different address. Enter its external URL.",
  gitlab_instance_app_invalid:
    "Enter the Application ID and Secret exactly as GitLab shows them.",
  gitlab_instance_disabled: "This GitLab instance is disabled.",
  gitlab_instance_limit: "You can register up to 3 GitLab instances.",
  rate_limited: "Too many attempts. Wait 15 minutes and try again.",
  unavailable:
    "That did not work. Check the Application ID, Secret, scopes and redirect URI, then try again.",
};

type Props = {
  readonly searchParams?: Promise<
    Record<string, string | string[] | undefined>
  >;
};

export async function GitLabInstanceAppPage({
  searchParams,
  renderCatalogue,
}: Props & {
  /** The project list, composed by the page to keep features apart. */
  readonly renderCatalogue?: (instance: {
    readonly id: string;
    readonly baseUrl: string;
  }) => React.ReactNode;
}): Promise<React.ReactElement> {
  const actor = await getDashboardSignedInActor({ readOnly: true });
  if (actor === null)
    redirect("/auth/signin?callbackUrl=%2Fsetup%2Fgitlab%2Finstance");
  if (gitLabInstancesConfiguration(actor.userId) === null) notFound();
  const params = (await searchParams) ?? {};
  const method =
    params.method === "oauth" || params.method === "token" ? params.method : "";
  const workspaceId =
    typeof params.workspaceId === "string" ? params.workspaceId : "";
  const url = typeof params.url === "string" ? params.url : "";
  let result = typeof params.result === "string" ? params.result : "";
  let baseUrl: string | null = null;
  if (url) {
    try {
      baseUrl = parseUserGitLabBaseUrl(url);
    } catch (error) {
      if (!(error instanceof GitLabInstanceError)) throw error;
      result = error.code;
    }
  }
  const [apps, connections] = await Promise.all([
    listGitLabInstanceApps(getPrisma(), actor.userId),
    listGitLabInstanceConnections(actor.userId, baseUrl),
  ]);

  const registration = baseUrl
    ? await getPrisma().gitLabInstanceRegistrationAttempt.findUnique({
        where: {
          instanceId_ownerUserId: {
            instanceId: gitLabInstanceId(baseUrl),
            ownerUserId: actor.userId,
          },
        },
        select: { status: true, recoveredClientId: true },
      })
    : null;
  const uncertainRegistration =
    registration !== null &&
    !["completed", "failed"].includes(registration.status);

  return (
    <main className="mx-auto w-full max-w-2xl space-y-8 px-4 py-8">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold text-cyan-50">Your GitLab</h1>
        <p className="text-sm leading-6 text-slate-300">
          Connect a self-managed GitLab that has a public https address. Enter
          the address, then choose how to connect.
        </p>
      </header>
      {Object.hasOwn(notices, result) ? (
        <p role="status" className="text-sm text-amber-100">
          {notices[result]}
        </p>
      ) : null}
      <form method="get" className="space-y-3">
        <TextField
          label="GitLab URL"
          name="url"
          type="url"
          required
          maxLength={2048}
          defaultValue={baseUrl ?? url}
          placeholder="https://gitlab.example.com"
        />
        {workspaceId ? (
          <input type="hidden" name="workspaceId" value={workspaceId} />
        ) : null}
        <Button type="submit" variant="outline">
          Continue
        </Button>
      </form>
      {baseUrl ? (
        <nav aria-label="Connection method" className="flex flex-wrap gap-2">
          <LinkButton
            href={gitLabInstanceSetupHref({
              url: baseUrl,
              method: "oauth",
              workspaceId,
            })}
            variant={method === "oauth" ? "solid" : "outline"}
          >
            OAuth app (recommended, GitLab 19.0+)
          </LinkButton>
          <LinkButton
            href={gitLabInstanceSetupHref({
              url: baseUrl,
              method: "token",
              workspaceId,
            })}
            variant={method === "token" ? "solid" : "outline"}
          >
            Basic setup (token)
          </LinkButton>
        </nav>
      ) : null}
      {baseUrl && method === "token" ? (
        <GitLabBasicSetup baseUrl={baseUrl} workspaceId={workspaceId} />
      ) : null}
      {baseUrl && method === "oauth" ? (
        <section className="space-y-4 border-t border-cyan-200/10 pt-6">
          {!connections.some(
            (connection) =>
              connection.baseUrl === baseUrl && connection.authorizable,
          ) ? (
            <section className="space-y-3">
              <h2 className="text-lg font-semibold text-cyan-50">
                Create a personal OAuth application
              </h2>
              <p className="text-sm leading-6 text-slate-300">
                Use a short-lived classic personal access token with api scope.
                This grants broad access to your GitLab account. Group, project,
                service account and fine-grained tokens are not supported. The
                token is used only for this request; revoke it after
                registration. You will separately authorize OAuth with the same
                account.
              </p>
              {uncertainRegistration ? (
                <p role="status" className="text-sm text-amber-100">
                  {registration?.recoveredClientId
                    ? `Verified Application ID ${registration.recoveredClientId}. Save its Secret below.`
                    : notices.registration_unknown}
                </p>
              ) : null}
              <GitLabPersonalAppForm
                baseUrl={baseUrl}
                allowCreate={!uncertainRegistration}
              />
              <a
                href={`${baseUrl}/-/user_settings/applications`}
                target="_blank"
                rel="noreferrer"
                className="text-sm text-cyan-200"
              >
                Open your GitLab applications
              </a>
            </section>
          ) : null}
          <h2 className="text-lg font-semibold text-cyan-50">
            Use an existing application
          </h2>
          <p className="text-sm leading-6 text-slate-300 [overflow-wrap:anywhere]">
            On {baseUrl}, create an application (user, group or instance-wide).
            Keep “Confidential” checked, select the scopes api and read_api, and
            use this redirect URI:
          </p>
          <CodeBlock code={gitLabInstanceCallbackUrl(baseUrl)} />
          <p className="text-sm leading-6 text-slate-300">
            ReviewRouter creates one service account per project; GitLab Free
            allows 100 on the whole instance.
          </p>
          <p className="text-sm leading-6 text-amber-100">
            {gitLabRunnerWarning}
          </p>
          <p className="text-sm leading-6 text-amber-100">
            {gitLabPrivilegedRunnerWarning}
          </p>
          <GitLabRunnerGuide baseUrl={baseUrl} />
          <form
            method="post"
            action="/api/connections/gitlab/instances"
            className="space-y-3"
          >
            <input type="hidden" name="url" value={baseUrl} />
            <TextField
              label="Application ID"
              name="clientId"
              defaultValue={
                uncertainRegistration
                  ? (registration?.recoveredClientId ?? "")
                  : ""
              }
              readOnly={
                uncertainRegistration && !!registration?.recoveredClientId
              }
              required
              maxLength={256}
              autoComplete="off"
              spellCheck={false}
            />
            <TextField
              label="Secret"
              name="clientSecret"
              type="password"
              required
              maxLength={256}
              autoComplete="off"
              hint="Stored encrypted and never shown again. An existing client ID cannot be replaced here."
            />
            <Button
              type="submit"
              disabled={
                uncertainRegistration && !registration?.recoveredClientId
              }
            >
              Save application
            </Button>
          </form>
        </section>
      ) : null}
      {connections.length > 0 ? (
        <section className="space-y-4 border-t border-cyan-200/10 pt-6">
          <h2 className="text-lg font-semibold text-cyan-50">Authorization</h2>
          <p className="text-sm leading-6 text-slate-300">
            {gitLabRunnerWarning}
          </p>
          <p className="text-sm leading-6 text-slate-300">
            {gitLabPrivilegedRunnerWarning}
          </p>
          {connections.map((connection) => (
            <div key={connection.instanceId} className="space-y-3">
              <InstanceConnection connection={connection} />
              {connection.status.state === "connected" &&
              connection.status.scope === "api"
                ? renderCatalogue?.({
                    id: connection.instanceId,
                    baseUrl: connection.baseUrl,
                  })
                : null}
            </div>
          ))}
        </section>
      ) : null}
      {apps.length > 0 ? (
        <section className="space-y-2 border-t border-cyan-200/10 pt-6">
          <h2 className="text-lg font-semibold text-cyan-50">
            Your applications
          </h2>
          <ul className="space-y-1 text-sm text-slate-300 [overflow-wrap:anywhere]">
            {apps.map((app) => (
              <li key={app.baseUrl}>
                {app.baseUrl}, application {app.clientId}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}

function InstanceConnection({
  connection: { instanceId, baseUrl, authorizable, status },
}: {
  readonly connection: GitLabInstanceConnection;
}): React.ReactElement {
  const connected = status.state === "connected";
  const revision = status.revision ?? "absent";
  const action = `/api/connections/gitlab/instances/${instanceId}`;
  const forms = [
    ...(authorizable && !(connected && status.scope === "api")
      ? [
          {
            path: "begin",
            label: "Authorize read access",
            show: !connected,
          },
          { path: "setup-consent", label: "Authorize setup", show: true },
        ]
      : []),
    { path: "disconnect", label: "Disconnect", show: status.revision !== null },
  ].filter((form) => form.show);
  return (
    <div className="space-y-2">
      <p className="text-sm leading-6 text-slate-300 [overflow-wrap:anywhere]">
        {baseUrl}:{" "}
        {connected
          ? `connected as ${status.login}, ${status.scope === "api" ? "setup access" : "read access"}.`
          : status.state === "missing"
            ? "not authorized yet."
            : "authorization needs to be renewed."}
      </p>
      <div className="flex flex-wrap gap-2">
        {forms.map((form) => (
          <form key={form.path} action={`${action}/${form.path}`} method="post">
            <input type="hidden" name="revision" value={revision} />
            <FormSubmitButton
              variant={form.path === "disconnect" ? "outline" : "solid"}
              pendingLabel="Working…"
              idleLabel={form.label}
            />
          </form>
        ))}
      </div>
    </div>
  );
}
