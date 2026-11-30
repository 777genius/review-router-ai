import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Card } from "@reviewrouter/ui";
import { getDashboardMutationStatus } from "../../../src/server/dashboard-mutations";
import { loadGitLabConnectionView } from "../../../src/server/gitlab-connection-view";
import { FormSubmitButton } from "../../form-submit-button";
import { createNoIndexPageMetadata } from "../../seo";
import { GitLabConsentPanel, GitLabConsentStartForm } from "./consent-controls";

export const dynamic = "force-dynamic";
export const metadata: Metadata = createNoIndexPageMetadata({
  title: "GitLab connection",
  description: "Manage GitLab product access separately from sign-in.",
});

export default async function GitLabConnectionPage({
  searchParams,
}: {
  readonly searchParams?: Promise<
    Record<string, string | string[] | undefined>
  >;
}) {
  const status = await getDashboardMutationStatus();
  if (!status.signedIn)
    redirect("/auth/signin?callbackUrl=%2Fconnections%2Fgitlab");
  const params = searchParams ? await searchParams : {};
  const consent =
    typeof params.consent === "string" ? params.consent : undefined;
  const view = await loadGitLabConnectionView(consent);
  return (
    <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
      <h1 className="text-3xl font-semibold text-cyan-50">GitLab connection</h1>
      <GitLabConsentPanel
        view={view}
        result={
          typeof params.gitlabResult === "string"
            ? params.gitlabResult
            : undefined
        }
      />
      {view.configured && !view.unavailable && view.confirmation === null ? (
        <Card className="space-y-4">
          <GitLabConsentStartForm
            purpose="inventory"
            revision={view.inventory?.revision ?? null}
            resume={{ workspaceId: null, sourceUrl: null, projectIds: [] }}
            disabled={!status.enabled || view.inventory?.state === "busy"}
          />
          {view.inventory?.state === "connected" ? (
            <form
              action="/api/connections/gitlab/disconnect"
              method="post"
              className="space-y-3 border-t border-cyan-200/10 pt-4"
            >
              <input
                type="hidden"
                name="revision"
                value={view.inventory.revision ?? "absent"}
              />
              <p className="text-sm leading-6 text-slate-300">
                Disconnect your GitLab access and pending installation approval.
                Your sign-in, workspaces and installed repositories stay in
                place.
              </p>
              <FormSubmitButton
                variant="outline"
                disabled={!status.enabled}
                pendingLabel="Disconnecting…"
                idleLabel="Disconnect GitLab"
              />
            </form>
          ) : null}
        </Card>
      ) : null}
    </main>
  );
}
