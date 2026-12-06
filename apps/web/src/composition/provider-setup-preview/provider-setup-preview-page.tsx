import type React from "react";
import { notFound } from "next/navigation";
import { readDashboardSearchParam } from "../../features/dashboard-navigation/public";
import {
  ProviderListPreviewClient,
  ProviderSetupPreviewClient,
  WorkspaceOtherSettings,
  ReviewPauseControl,
  type ProviderListPreviewState,
  type ProviderSetupPreviewState,
} from "../../features/provider-setup/ui";
import { repositorySetupActions } from "../repository-actions";

type ProviderSetupPreviewPageProps = {
  readonly searchParams?: Promise<
    Record<string, string | string[] | undefined>
  >;
};

/**
 * Fixture-only visual review of the provider screens; off unless enabled.
 *
 * - `?state=default|no-default&viewer=owner|member&access=on|off`: the
 *   provider lines, the repository rows and the provider dialog (S5).
 * - `?screen=providers&list=several|empty&viewer=owner|member&access=on|off`:
 *   the Providers list.
 * - `?screen=other&viewer=owner|member&access=on|off`: Other with Access
 *   rights.
 */
export async function ProviderSetupPreviewPage({
  searchParams,
}: ProviderSetupPreviewPageProps): Promise<React.ReactElement> {
  if (process.env.REVIEW_ROUTER_ENABLE_PROVIDER_SETUP_PREVIEW !== "1")
    notFound();
  const params = searchParams ? await searchParams : {};
  const param = (name: string) => readDashboardSearchParam(params[name]);
  const screen = param("screen");
  const viewer = param("viewer") === "member" ? "member" : "owner";
  const adminOnly = param("access") === "on";
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-5xl flex-col gap-5 px-4 py-6 sm:px-6 md:py-10">
      {screen === "providers" ? (
        <ProviderListPreviewClient
          state={
            {
              list: param("list") === "empty" ? "empty" : "several",
              viewer,
              adminOnly,
            } satisfies ProviderListPreviewState
          }
        />
      ) : screen === "other" ? (
        <div id="dashboard-section-content" className="min-w-0">
          <h2 className="text-2xl font-semibold text-cyan-50">Other</h2>
          <div id="access-rights">
            <WorkspaceOtherSettings
              workspaceId="preview-workspace"
              reviewDraftPullRequests
              reviewsPaused={param("paused") === "on"}
              providerManagementAdminOnly={adminOnly}
              canEdit={viewer === "owner"}
            />
            <ReviewPauseControl
              workspaceId="preview-workspace"
              repositoryId="preview-repository"
              paused={param("repositoryPaused") === "on"}
              workspacePaused={param("paused") === "on"}
              canEdit={viewer === "owner"}
            />
          </div>
        </div>
      ) : (
        <ProviderSetupPreviewClient
          setupActions={repositorySetupActions}
          state={
            (param("state") === "no-default"
              ? "no-default"
              : "default") satisfies ProviderSetupPreviewState
          }
          viewer={{ role: viewer, adminOnly }}
        />
      )}
    </main>
  );
}
