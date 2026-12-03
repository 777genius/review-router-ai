import { Badge } from "@reviewrouter/ui";
import type { summarizeRepositorySetup } from "../../features/repository/public";
import { retryOutboxEventClientAction } from "../../features/repository/adapters/actions/outbox-retry-actions";
import {
  DashboardActionForm,
  FormSubmitButton,
} from "../../features/dashboard-mutations/ui";
import type { DashboardWorkspaceData } from "./dashboard-workspace-data";

export function outboxFailureHeadline(lastErrorCode: string | null): string {
  switch (lastErrorCode) {
    case "handler_error":
      return "Background processing failed — open for the captured error.";
    case "unsupported_event_version":
      return "No handler is registered for this event version.";
    case "processing_stale":
      return "A previous processing attempt timed out and was requeued.";
    default:
      return "Technical details";
  }
}

export function SupportMetric({
  label,
  value,
  hint,
}: {
  readonly label: string;
  readonly value: string;
  readonly hint: string;
}): React.ReactElement {
  return (
    <div className="rounded-lg border border-fuchsia-200/10 bg-slate-950/70 p-3">
      <p className="text-xs uppercase tracking-[0.16em] text-fuchsia-100">
        {label}
      </p>
      <p className="mt-2 text-lg font-semibold text-cyan-50">{value}</p>
      <p className="mt-1 text-xs text-slate-400">{hint}</p>
    </div>
  );
}

export function WorkspaceDiagnostics({
  workspace,
  workspaceHealth,
  supportDiagnostics,
  outboxFailures,
  hasWorkspaceWideAccess,
  mutationsEnabled,
}: {
  readonly workspace: DashboardWorkspaceData["workspace"];
  readonly workspaceHealth: ReturnType<typeof summarizeRepositorySetup>;
  readonly supportDiagnostics: DashboardWorkspaceData["supportDiagnostics"];
  readonly outboxFailures: DashboardWorkspaceData["outboxFailures"];
  readonly hasWorkspaceWideAccess: boolean;
  readonly mutationsEnabled: boolean;
}): React.ReactElement {
  return (
    <>
      <div className="rounded-[1.5rem] border border-cyan-200/10 bg-slate-950/60 p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.035)]">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Badge tone={workspaceHealth.tone}>Readiness</Badge>
          <span className="text-xs uppercase tracking-[0.16em] text-slate-400">
            {workspaceHealth.ready} ready / {workspaceHealth.settingUp}{" "}
            setting up / {workspaceHealth.attention} attention /{" "}
            {workspaceHealth.notSetUp} not set up
          </span>
        </div>
        <p className="text-sm leading-6 text-slate-300">
          This is metadata-only repository health. It does not include
          code, diffs, prompts, or provider output.
        </p>
      </div>

      {supportDiagnostics ? (
        <div className="rounded-[1.5rem] border border-magenta-300/20 bg-fuchsia-400/10 p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.035)]">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Badge tone="accent">Support diagnostics</Badge>
            <span className="text-xs uppercase tracking-[0.16em] text-slate-400">
              metadata only / no code, diffs, prompts, or secrets
            </span>
          </div>
          <div className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-6">
            <SupportMetric
              label="Repositories"
              value={`${supportDiagnostics.repositoryCounts.selected}/${supportDiagnostics.repositoryCounts.total}`}
              hint={`${supportDiagnostics.repositoryCounts.notConfigured} missing workflow`}
            />
            <SupportMetric
              label="Provider"
              value={`${supportDiagnostics.providerCounts.configured} configured`}
              hint={`${supportDiagnostics.providerCounts.missing + supportDiagnostics.providerCounts.staleOrInvalid} need setup`}
            />
            <SupportMetric
              label="Outbox"
              value={`${supportDiagnostics.outboxCounts.deadLetter} dead-letter`}
              hint={`${supportDiagnostics.outboxCounts.pending} pending`}
            />
            <SupportMetric
              label="Workflow PRs"
              value={`${supportDiagnostics.workflowProvisioningCounts.setup_pr_open ?? 0} open`}
              hint={`${supportDiagnostics.workflowProvisioningCounts.failed ?? 0} failed`}
            />
            <SupportMetric
              label="Action runs"
              value={`${supportDiagnostics.actionRunCounts.repositoriesWithReports} reports`}
              hint={`${supportDiagnostics.actionRunCounts.criticalFindings} critical / ${supportDiagnostics.actionRunCounts.inlineComments} inline`}
            />
            <SupportMetric
              label="Previous memory"
              value={`${supportDiagnostics.memoryCounts.items.total} retained records`}
              hint="Kept for migration review"
            />
          </div>
          {supportDiagnostics.recentAuditActions.length > 0 ? (
            <p className="mt-3 text-xs leading-5 text-slate-400">
              Recent audit actions:{" "}
              {supportDiagnostics.recentAuditActions
                .slice(0, 4)
                .join(", ")}
            </p>
          ) : null}
        </div>
      ) : null}

      {hasWorkspaceWideAccess ? (
        <>
          <div className="rounded-[1.5rem] border border-cyan-200/10 bg-slate-950/60 p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.035)]">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Badge
                tone={outboxFailures.length > 0 ? "warning" : "success"}
              >
                Operational queue
              </Badge>
              <span className="text-xs uppercase tracking-[0.16em] text-slate-400">
                dead letters / retries
              </span>
            </div>
            {outboxFailures.length === 0 ? (
              <p className="text-sm leading-6 text-slate-400">
                No stuck or failed background events for this workspace.
              </p>
            ) : (
              <div className="grid gap-3">
                {outboxFailures.map((event) => (
                  <div
                    key={event.id}
                    className="grid gap-3 rounded-lg border border-amber-200/10 bg-amber-300/10 p-3 md:grid-cols-[1fr_auto]"
                  >
                    <div>
                      <p className="text-sm font-semibold text-amber-50">
                        {event.type}@v{event.version} / {event.status}
                      </p>
                      <p className="mt-1 text-xs leading-5 text-slate-300">
                        Attempts {event.attempts}/{event.maxAttempts}
                        {event.lastErrorCode
                          ? ` - ${event.lastErrorCode}`
                          : ""}
                      </p>
                      {event.safeLastErrorSummary ? (
                        <details className="mt-1">
                          <summary className="cursor-pointer text-xs font-semibold text-slate-300">
                            {outboxFailureHeadline(event.lastErrorCode)}
                          </summary>
                          <p className="mt-1 text-xs leading-5 text-slate-400">
                            {event.safeLastErrorSummary}
                          </p>
                        </details>
                      ) : null}
                      <p className="mt-1 text-[11px] uppercase tracking-[0.14em] text-slate-500">
                        Updated {event.updatedAt.toISOString()}
                      </p>
                    </div>
                    <DashboardActionForm
                      action={retryOutboxEventClientAction}
                      fallbackParams={{
                        error: "dashboard_action_failed",
                        workspace: workspace.id,
                        section: "diagnostics",
                      }}
                      className="self-center"
                    >
                      <input
                        type="hidden"
                        name="workspaceId"
                        value={workspace.id}
                      />
                      <input
                        type="hidden"
                        name="eventId"
                        value={event.id}
                      />
                      <FormSubmitButton
                        variant="outline"
                        size="sm"
                        disabled={
                          !mutationsEnabled ||
                          event.status !== "dead_letter"
                        }
                        idleLabel="Retry"
                        pendingLabel="Retrying..."
                      />
                    </DashboardActionForm>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-[1.5rem] border border-cyan-200/10 bg-slate-950/60 p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.035)]">
            <p className="mb-3 text-xs uppercase tracking-[0.16em] text-cyan-100">
              Recent audit
            </p>
            {workspace.auditEvents.length === 0 ? (
              <p className="text-sm text-slate-400">
                No audit events yet.
              </p>
            ) : (
              <ul className="space-y-2 text-sm text-slate-300">
                {workspace.auditEvents.map((event) => (
                  <li
                    key={`${event.action}-${event.targetType}-${event.createdAt.toISOString()}`}
                    className="flex flex-wrap items-center justify-between gap-2"
                  >
                    <span>
                      {event.action} by {event.actor}
                    </span>
                    <span className="text-xs text-slate-500">
                      {event.createdAt.toISOString()}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      ) : null}
    </>
  );
}
