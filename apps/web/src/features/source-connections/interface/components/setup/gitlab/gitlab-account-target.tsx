import { LinkButton } from "@reviewrouter/ui";

export const gitLabNamespaceOwnerRequired =
  "An owner of this GitLab namespace needs to connect ReviewRouter first. After that you can connect this project yourself.";

export type Target = Readonly<{
  workspaceName: string;
  workspaceSlug: string;
  exists: boolean;
  canConnect: boolean;
  canManage: boolean;
  connectedByOther: boolean;
  connectedElsewhere: null | Readonly<{
    workspace: null | Readonly<{ id: string; name: string }>;
  }>;
}>;

export function parseTarget(value: unknown): Target {
  const target = value as Partial<Target> | null;
  if (
    !target ||
    typeof target.workspaceName !== "string" ||
    typeof target.workspaceSlug !== "string" ||
    !/^gl-(?:[0-9a-f]{32}-)?[1-9][0-9]*$/u.test(target.workspaceSlug) ||
    typeof target.exists !== "boolean" ||
    typeof target.canConnect !== "boolean" ||
    typeof target.canManage !== "boolean" ||
    typeof target.connectedByOther !== "boolean" ||
    typeof target.connectedElsewhere !== "object" ||
    (target.connectedElsewhere !== null &&
      target.connectedElsewhere.workspace !== null &&
      (typeof target.connectedElsewhere.workspace?.id !== "string" ||
        typeof target.connectedElsewhere.workspace.name !== "string"))
  )
    throw new Error("project_unavailable");
  return target as Target;
}

export function GitLabTargetNotes({
  target,
}: {
  readonly target: Target;
}): React.ReactElement {
  const elsewhere = target.connectedElsewhere;
  return (
    <div className="space-y-1 text-sm text-slate-300 [overflow-wrap:anywhere]">
      {elsewhere ? (
        elsewhere.workspace ? (
          <div className="flex flex-col items-start gap-3">
            <p role="status" className="text-amber-100">
              This project is already connected in your{" "}
              {elsewhere.workspace.name} workspace. Manage its reviews there.
            </p>
            <LinkButton
              href={`/dashboard?workspace=${encodeURIComponent(elsewhere.workspace.id)}`}
            >
              Open that workspace
            </LinkButton>
          </div>
        ) : (
          <p role="status" className="text-amber-100">
            This project is already connected in another workspace. Ask an admin
            of that workspace to manage its reviews, or contact support to move
            it.
          </p>
        )
      ) : !target.canConnect ? (
        <p role="status" className="text-amber-100">
          {gitLabNamespaceOwnerRequired}
        </p>
      ) : (
        <p>
          Will be added to{" "}
          <strong className="text-cyan-50">{target.workspaceName}</strong>
          {target.exists ? "" : " (new workspace)"}
        </p>
      )}
      {!elsewhere && target.canConnect && !target.canManage ? (
        <p>
          Reviews will use the AI provider of the {target.workspaceName}{" "}
          workspace, managed by its admins.
        </p>
      ) : null}
      {target.connectedByOther ? (
        <p role="status" className="text-amber-100">
          Another person connected this project. Only that person can continue
          its setup.
        </p>
      ) : null}
    </div>
  );
}
