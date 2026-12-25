import {
  getDashboardMutationStatus,
  getDashboardWorkspaceScope,
} from "../../../../../workspace-access/server";
import { getPrisma } from "../../../../../../platform/database/prisma";
import { GitLabConnectWizard } from "./gitlab-connect-wizard";

export const gitLabRunnerWarning =
  "Reviews run on your runners. Their administrators can access the review credentials.";

/** Token setup on a user's own GitLab; its limits come before the fields. */
export async function GitLabBasicSetup({
  baseUrl,
  workspaceId: requestedWorkspaceId,
}: {
  readonly baseUrl: string;
  readonly workspaceId: string;
}): Promise<React.ReactElement> {
  const [mutations, workspaceId] = await Promise.all([
    getDashboardMutationStatus(),
    resolveWorkspaceId(requestedWorkspaceId),
  ]);
  return (
    <section className="space-y-4 border-t border-cyan-200/10 pt-6">
      <h2 className="text-lg font-semibold text-cyan-50">Basic setup</h2>
      <div className="space-y-2 text-sm leading-6 text-slate-300">
        <p>Before you enter a token, know what Basic setup does not do:</p>
        <ul className="list-disc pl-5">
          <li>no protected review</li>
          <li>no automatic updates of the review branch</li>
          <li>no token rotation</li>
          <li>no “Repo access” by GitLab role</li>
          <li>
            the review token is visible to people who can edit CI in the project
          </li>
        </ul>
        <p className="text-amber-100">{gitLabRunnerWarning}</p>
      </div>
      {!mutations.enabled ? (
        <p role="status" className="text-sm text-amber-100">
          Changes are disabled on this dashboard.
        </p>
      ) : workspaceId ? (
        <GitLabConnectWizard workspaceId={workspaceId} instanceUrl={baseUrl} />
      ) : (
        <p role="status" className="text-sm text-amber-100">
          You need a workspace to use Basic setup.
        </p>
      )}
    </section>
  );
}

async function resolveWorkspaceId(
  requestedWorkspaceId: string,
): Promise<string | null> {
  const input = {
    requestedWorkspaceId,
    workspaceScope: await getDashboardWorkspaceScope(),
  };
  const prisma = getPrisma();
  if (input.requestedWorkspaceId) {
    const allowed =
      input.workspaceScope.kind === "all" ||
      (input.workspaceScope.kind === "workspace_ids" &&
        input.workspaceScope.workspaceIds.includes(input.requestedWorkspaceId));
    if (!allowed) return null;
    const workspace = await prisma.workspace.findUnique({
      where: { id: input.requestedWorkspaceId },
      select: { id: true },
    });
    return workspace?.id ?? null;
  }

  if (
    input.workspaceScope.kind === "workspace_ids" &&
    input.workspaceScope.workspaceIds.length > 0
  ) {
    return input.workspaceScope.workspaceIds[0] ?? null;
  }

  if (input.workspaceScope.kind === "all") {
    const workspace = await prisma.workspace.findFirst({
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    return workspace?.id ?? null;
  }

  return null;
}
