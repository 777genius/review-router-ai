import { Checkbox } from "@reviewrouter/ui";
import { FormSubmitButton } from "../form-submit-button";
import { DashboardActionForm } from "./dashboard-action-form";
import { saveReviewPauseClientAction } from "./review-pause-actions";

export function ReviewPauseControl({
  workspaceId,
  repositoryId,
  paused,
  workspacePaused = false,
  canEdit,
}: {
  readonly workspaceId: string;
  readonly repositoryId?: string;
  readonly paused: boolean;
  readonly workspacePaused?: boolean;
  readonly canEdit: boolean;
}): React.ReactElement {
  const label = repositoryId
    ? "Pause reviews for this repository"
    : "Pause reviews for this workspace";
  return (
    <section
      aria-label={label}
      className="grid gap-3 border-b border-cyan-200/10 py-5"
    >
      <DashboardActionForm
        key={`${workspaceId}:${repositoryId ?? "workspace"}:${paused}`}
        action={saveReviewPauseClientAction}
        fallbackParams={{
          workspace: workspaceId,
          section: repositoryId ? "repositories" : "other",
          error: "dashboard_action_failed",
        }}
        className="grid gap-3"
      >
        <input type="hidden" name="workspaceId" value={workspaceId} />
        {repositoryId ? (
          <input type="hidden" name="repositoryId" value={repositoryId} />
        ) : null}
        <label className="flex items-start gap-3">
          <Checkbox
            name="reviewsPaused"
            defaultChecked={paused}
            disabled={!canEdit}
            className="mt-0.5"
          />
          <span>
            <span className="block text-sm font-semibold text-cyan-50">
              {label}
            </span>
            <span className="mt-1 block max-w-2xl text-sm leading-6 text-slate-400">
              Stop new automatic and manual reviews. Reviews already running
              finish normally. Queued reviews wait until resumed, then follow
              the usual review checks.
            </span>
          </span>
        </label>
        <p role="status" className="text-sm text-slate-400">
          {workspacePaused && repositoryId
            ? "Workspace reviews are paused. This repository’s setting applies when the workspace resumes."
            : paused
              ? "Reviews are paused."
              : "Reviews are not paused."}
        </p>
        {canEdit ? (
          <div>
            <FormSubmitButton
              idleLabel="Save review pause"
              pendingLabel="Saving..."
            />
          </div>
        ) : null}
      </DashboardActionForm>
    </section>
  );
}
