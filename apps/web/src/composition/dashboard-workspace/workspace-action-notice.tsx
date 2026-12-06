import {
  workflowSetupOutcomePresentation,
  dashboardErrorText,
} from "../../features/dashboard-mutations/public";
import { Badge, LinkButton } from "@reviewrouter/ui";
import { safeGitHubDashboardLink } from "../../features/repository/public";
import type { DashboardWorkspaceData } from "./dashboard-workspace-data";
import { readParam } from "./dashboard-search-params";

export function WorkspaceActionNotice({
  params,
  orgRuleset,
}: {
  readonly params: Record<string, string | string[] | undefined>;
  readonly orgRuleset: DashboardWorkspaceData["orgRuleset"];
}): React.ReactElement | null {
  const rawError = readParam(params.error);
  const error =
    rawError === "org_admin_permission_required" &&
    orgRuleset?.safeErrorCode === "org_rulesets_not_supported"
      ? "org_rulesets_not_supported"
      : rawError;
  if (!error) return null;

  const pullRequestUrl = safeGitHubDashboardLink(readParam(params.pr));
  const outcome = workflowSetupOutcomePresentation({
    error,
    setupOutcome: readParam(params.setupOutcome),
    pr: pullRequestUrl ?? "",
    recoveryError: readParam(params.recoveryError),
    workflowPath: readParam(params.workflowPath),
  });

  return (
    <div
      className={[
        "rounded-2xl border p-4 text-sm leading-6",
        outcome
          ? "border-amber-300/25 bg-amber-300/10 text-amber-50"
          : "border-red-300/25 bg-red-300/10 text-red-50",
      ].join(" ")}
    >
      <div className="grid gap-3 md:grid-cols-[auto_minmax(0,1fr)_auto] md:items-center">
        <Badge tone={outcome ? "warning" : "danger"}>
          {outcome?.title ?? "Action failed"}
        </Badge>
        <p>{outcome?.body ?? dashboardErrorText(error)}</p>
        {pullRequestUrl ? (
          <LinkButton
            href={pullRequestUrl}
            target="_blank"
            rel="noreferrer"
            size="sm"
          >
            Open pull request
          </LinkButton>
        ) : null}
      </div>
    </div>
  );
}
