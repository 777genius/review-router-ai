import { LinkButton } from "@reviewrouter/ui";
import {
  canDashboardActorAdminWorkspace,
  getDashboardMutationStatus,
  getDashboardSignedInActor,
  getDashboardWorkspaceScope,
} from "../../../../../workspace-access/server";
import { getPrisma } from "../../../../../../platform/database/prisma";
import { GitLabConnectWizard } from "./gitlab-connect-wizard";
import { gitLabRunnerWarning } from "./gitlab-runner-warnings";

const workspaceChoiceLimit = 40;

type WorkspaceChoice = {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
};

export function gitLabInstanceSetupHref(input: {
  readonly url: string;
  readonly method: "oauth" | "token";
  readonly workspaceId: string;
}): string {
  const query = new URLSearchParams({ url: input.url, method: input.method });
  if (input.workspaceId) query.set("workspaceId", input.workspaceId);
  return `/setup/gitlab/instance?${query.toString()}`;
}

/** Token setup on a user's own GitLab; its limits come before the fields. */
export async function GitLabBasicSetup({
  baseUrl,
  workspaceId: requestedWorkspaceId,
}: {
  readonly baseUrl: string;
  readonly workspaceId: string;
}): Promise<React.ReactElement> {
  const [mutations, choices] = await Promise.all([
    getDashboardMutationStatus(),
    listAdminWorkspaces(),
  ]);
  // Never pick between workspaces for the user: the project would silently
  // land in the wrong one.
  const selected = requestedWorkspaceId
    ? choices.find((choice) => choice.id === requestedWorkspaceId)
    : choices.length === 1
      ? choices[0]
      : undefined;
  const href = (workspaceId: string) =>
    gitLabInstanceSetupHref({ url: baseUrl, method: "token", workspaceId });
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
      ) : selected ? (
        <div className="space-y-3">
          <p className="text-sm text-slate-300 [overflow-wrap:anywhere]">
            Projects will be added to{" "}
            <strong className="text-cyan-50">{selected.name}</strong>.{" "}
            {choices.length > 1 ? (
              <a href={href("")} className="underline">
                Change workspace
              </a>
            ) : null}
          </p>
          <GitLabConnectWizard
            key={selected.id}
            workspaceId={selected.id}
            instanceUrl={baseUrl}
          />
        </div>
      ) : choices.length > 0 ? (
        <div className="space-y-2">
          <p role="status" className="text-sm text-amber-100">
            Choose the workspace for these projects.
          </p>
          <ul className="flex flex-wrap gap-2">
            {choices.map((choice) => (
              <li key={choice.id}>
                <LinkButton href={href(choice.id)} variant="outline">
                  {choice.name} ({choice.slug})
                </LinkButton>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p role="status" className="text-sm text-amber-100">
          You need to manage a workspace to use Basic setup.
        </p>
      )}
    </section>
  );
}

/** Only workspaces the server would accept for this setup. */
async function listAdminWorkspaces(): Promise<readonly WorkspaceChoice[]> {
  const [actor, scope] = await Promise.all([
    getDashboardSignedInActor({ readOnly: true }),
    getDashboardWorkspaceScope(),
  ]);
  if (!actor || scope.kind === "none") return [];
  const workspaces = await getPrisma().workspace.findMany({
    where: {
      deletionState: "active",
      ...(scope.kind === "workspace_ids"
        ? { id: { in: [...scope.workspaceIds] } }
        : {}),
    },
    orderBy: { name: "asc" },
    take: workspaceChoiceLimit,
    select: { id: true, name: true, slug: true },
  });
  const allowed = await Promise.all(
    workspaces.map((workspace) =>
      canDashboardActorAdminWorkspace({ actor, workspaceId: workspace.id }),
    ),
  );
  return workspaces.filter((_, index) => allowed[index]);
}
