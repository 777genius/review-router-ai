import {
  workflowSetupOutcomePresentation,
  dashboardErrorText,
  dashboardNoticeText,
  dashboardNoticeTitle,
  dashboardNoticeTone,
  repositoryAccessErrorPresentation,
} from "../../features/dashboard-mutations/public";
import { ActionToast } from "../../features/dashboard-mutations/ui";
import type { DashboardSection } from "../../features/dashboard-navigation/public";
import { safeGitHubDashboardLink } from "../../features/repository/public";
import { readParam } from "./dashboard-search-params";

const dashboardNoticeToastSearchParams = [
  "notice",
  "version",
  "pr",
  "setupOutcome",
  "recoveryError",
  "workflowPath",
  "error",
] as const;

const dashboardErrorToastSearchParams = [
  "error",
  "notice",
  "version",
  "pr",
  "setupOutcome",
  "recoveryError",
  "workflowPath",
] as const;

export function DashboardActionToast({
  params,
  selectedSection,
  secondaryAction,
}: {
  readonly params: Record<string, string | string[] | undefined>;
  readonly selectedSection: DashboardSection;
  readonly secondaryAction?: React.ReactNode;
}): React.ReactElement | null {
  const notice = readParam(params.notice);
  const error = readParam(params.error);
  const repository = readParam(params.repository);
  const prUrl = safeGitHubDashboardLink(readParam(params.pr)) ?? undefined;

  const outcome = workflowSetupOutcomePresentation({
    error,
    setupOutcome: readParam(params.setupOutcome),
    pr: prUrl ?? "",
    recoveryError: readParam(params.recoveryError),
    workflowPath: readParam(params.workflowPath),
  });
  if (outcome)
    return (
      <ActionToast
        {...outcome}
        clearUrlSearchParams={dashboardErrorToastSearchParams}
        setUrlSearchParams={{ section: selectedSection }}
      />
    );

  if (error) {
    const access = repositoryAccessErrorPresentation(error);
    return (
      <ActionToast
        tone="danger"
        title={access?.title ?? "Action needs attention"}
        body={dashboardErrorText(error)}
        actionUrl={access?.actionUrl}
        actionLabel={access?.actionLabel}
        clearUrlSearchParams={dashboardErrorToastSearchParams}
        setUrlSearchParams={{ section: selectedSection }}
      />
    );
  }

  if (!notice) return null;

  const autoOpenSetupPr = notice === "setup_pr_ready" ? prUrl : undefined;
  return (
    <ActionToast
      tone={dashboardNoticeTone(notice)}
      title={dashboardNoticeTitle(notice)}
      body={dashboardNoticeText(notice, repository)}
      actionUrl={prUrl}
      actionLabel={prUrl ? "Open setup PR" : undefined}
      secondaryAction={secondaryAction}
      autoOpenUrl={autoOpenSetupPr}
      storageKey={
        autoOpenSetupPr
          ? `reviewrouter:dashboard-setup-pr:${autoOpenSetupPr}`
          : undefined
      }
      clearUrlSearchParams={dashboardNoticeToastSearchParams}
      setUrlSearchParams={{ section: selectedSection }}
    />
  );
}
