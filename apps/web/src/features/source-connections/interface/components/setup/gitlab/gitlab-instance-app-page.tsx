import { notFound, redirect } from "next/navigation";
import {
  GitLabInstanceError,
  parseUserGitLabBaseUrl,
} from "@reviewrouter/features-gitlab-integration";
import { Button, CodeBlock, TextField } from "@reviewrouter/ui";
import { getDashboardSignedInActor } from "../../../../../workspace-access/server";
import { getPrisma } from "../../../../../../platform/database/prisma";
import {
  gitLabInstanceCallbackUrl,
  gitLabInstancesConfiguration,
  listGitLabInstanceApps,
} from "../../../../adapters/server/gitlab-instance-registry";

const notices: Readonly<Record<string, string>> = {
  saved:
    "Application saved. Authorizing with it is not available yet; you do not need to do anything else for now.",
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
  unavailable: "The application was not saved. Try again.",
};

type Props = {
  readonly searchParams?: Promise<
    Record<string, string | string[] | undefined>
  >;
};

export async function GitLabInstanceAppPage({
  searchParams,
}: Props): Promise<React.ReactElement> {
  if (gitLabInstancesConfiguration() === null) notFound();
  const actor = await getDashboardSignedInActor({ readOnly: true });
  if (actor === null)
    redirect("/auth/signin?callbackUrl=%2Fsetup%2Fgitlab%2Finstance");
  const params = (await searchParams) ?? {};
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
  const apps = await listGitLabInstanceApps(getPrisma(), actor.userId);

  return (
    <main className="mx-auto w-full max-w-2xl space-y-8 px-4 py-8">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold text-cyan-50">Your GitLab</h1>
        <p className="text-sm leading-6 text-slate-300">
          Register an OAuth application of your self-managed GitLab (19.0 or
          newer, public https address).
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
        <Button type="submit" variant="outline">
          Show application settings
        </Button>
      </form>
      {baseUrl ? (
        <section className="space-y-4 border-t border-cyan-200/10 pt-6">
          <p className="text-sm leading-6 text-slate-300 [overflow-wrap:anywhere]">
            On {baseUrl}, create an application (user, group or instance-wide).
            Keep “Confidential” checked, select the scopes api and read_api, and
            use this redirect URI:
          </p>
          <CodeBlock code={gitLabInstanceCallbackUrl(baseUrl)} />
          <form
            method="post"
            action="/api/connections/gitlab/instances"
            className="space-y-3"
          >
            <input type="hidden" name="url" value={baseUrl} />
            <TextField
              label="Application ID"
              name="clientId"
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
              hint="Stored encrypted and never shown again. Saving again replaces it."
            />
            <Button type="submit">Save application</Button>
          </form>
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
