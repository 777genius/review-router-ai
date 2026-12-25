import { notFound, redirect } from "next/navigation";
import {
  getDashboardMutationStatus,
  getDashboardSignedInActor,
} from "../../../../../workspace-access/server";
import {
  gitLabInstancesConfiguration,
  listGitLabInstanceConnections,
} from "../../../../server";
import { GitLabAccountSetup } from "./gitlab-account-setup";

type GitLabSetupPageProps = {
  readonly searchParams?: Promise<
    Record<string, string | string[] | undefined>
  >;
};

export async function GitLabSetupPage({
  searchParams,
}: GitLabSetupPageProps): Promise<React.ReactElement> {
  const params = searchParams ? await searchParams : {};
  const requestedWorkspaceId = readParam(params.workspaceId);
  const projectId = readParam(params.projectId);
  const callbackUrl = gitLabSetupCallbackUrl({
    workspaceId: requestedWorkspaceId,
    projectId,
    instanceId: readParam(params.instanceId),
  });
  const mutationStatus = await getDashboardMutationStatus();

  if (!mutationStatus.signedIn) {
    redirect(`/auth/signin?callbackUrl=${encodeURIComponent(callbackUrl)}`);
  }
  if (!mutationStatus.enabled) {
    redirect("/dashboard?error=dashboard_mutations_disabled");
  }

  if (/^[1-9]\d*$/.test(projectId)) {
    return (
      <main className="mx-auto w-full max-w-5xl px-4 py-8">
        <GitLabAccountSetup
          projectId={projectId}
          instance={await readInstance(readParam(params.instanceId))}
        />
      </main>
    );
  }
  // Token setup lives in the one flow for a user's own GitLab.
  const actor = await getDashboardSignedInActor({ readOnly: true });
  if (!actor || gitLabInstancesConfiguration(actor.userId) === null)
    redirect("/account/repositories");
  redirect(
    requestedWorkspaceId
      ? `/setup/gitlab/instance?workspaceId=${encodeURIComponent(requestedWorkspaceId)}`
      : "/setup/gitlab/instance",
  );
}

function readParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

function gitLabSetupCallbackUrl(input: {
  readonly workspaceId: string;
  readonly projectId: string;
  readonly instanceId: string;
}): string {
  const query = new URLSearchParams();
  if (input.workspaceId) query.set("workspaceId", input.workspaceId);
  if (input.projectId) query.set("projectId", input.projectId);
  if (input.instanceId) query.set("instanceId", input.instanceId);
  const suffix = query.toString();
  return suffix ? `/setup/gitlab?${suffix}` : "/setup/gitlab";
}

/** The instance of the user's own grant; an unknown id is not found. */
async function readInstance(
  instanceId: string,
): Promise<{ id: string; baseUrl: string } | undefined> {
  if (!instanceId) return undefined;
  const actor = await getDashboardSignedInActor({ readOnly: true });
  const connections = actor
    ? await listGitLabInstanceConnections(actor.userId, null)
    : [];
  const match = connections.find((item) => item.instanceId === instanceId);
  if (!match) notFound();
  return { id: match.instanceId, baseUrl: match.baseUrl };
}
