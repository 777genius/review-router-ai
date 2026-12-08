"use client";

import { workflowSetupOutcomePresentation } from "../../application/dashboard-error-copy";

import { useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ActionToast } from "./action-toast";
import { repositoryAccessErrorPresentation } from "../../application/dashboard-repository-access-copy";

export type DashboardActionFormAction = (
  formData: FormData,
) => Promise<{ readonly params: Record<string, string> }>;

type DashboardActionToast = {
  readonly key: number;
  readonly tone: "success" | "warning" | "danger" | "accent";
  readonly title: string;
  readonly body: string;
  readonly actionUrl?: string;
  readonly actionLabel?: string;
};

export function DashboardActionForm({
  action,
  fallbackParams,
  className,
  refresh = true,
  onComplete,
  children,
}: {
  readonly action: DashboardActionFormAction;
  readonly fallbackParams: Record<string, string>;
  readonly className?: string;
  readonly refresh?: boolean;
  /** Runs with the action's result, for example to invalidate a query. */
  readonly onComplete?: (params: Record<string, string>) => void;
  readonly children: ReactNode;
}): React.ReactElement {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [toast, setToast] = useState<DashboardActionToast | null>(null);

  async function submit(formData: FormData): Promise<void> {
    let params: Record<string, string>;
    try {
      ({ params } = await action(formData));
    } catch {
      params = fallbackParams;
    }

    replaceDashboardContextUrl(params);
    setToast((current) => ({
      ...dashboardActionToast(params),
      key: (current?.key ?? 0) + 1,
    }));
    onComplete?.(params);
    if (refresh) {
      startTransition(() => router.refresh());
    }
  }

  return (
    <form action={submit} className={className}>
      {toast ? (
        <ActionToast
          key={toast.key}
          tone={toast.tone}
          title={toast.title}
          body={toast.body}
          actionUrl={toast.actionUrl}
          actionLabel={toast.actionLabel}
        />
      ) : null}
      {children}
    </form>
  );
}

function replaceDashboardContextUrl(params: Record<string, string>): void {
  const url = new URL(window.location.href);
  let changed = false;

  for (const key of [
    "notice",
    "error",
    "pr",
    "setupOutcome",
    "recoveryError",
    "workflowPath",
    "version",
    "provisioning",
  ]) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key);
      changed = true;
    }
  }

  for (const key of ["workspace", "section", "memory_mode"] as const) {
    const value = params[key];
    if (value && url.searchParams.get(key) !== value) {
      url.searchParams.set(key, value);
      changed = true;
    }
  }

  if (!changed) return;

  const search = url.searchParams.toString();
  window.history.replaceState(
    window.history.state,
    "",
    `${url.pathname}${search ? `?${search}` : ""}${url.hash}`,
  );
}

function dashboardActionToast(
  params: Record<string, string>,
): Omit<DashboardActionToast, "key"> {
  const outcome = workflowSetupOutcomePresentation(params);
  if (outcome) return outcome;
  if (params.error) {
    const access = repositoryAccessErrorPresentation(params.error);
    return {
      tone: "danger",
      title: access?.title ?? "Action needs attention",
      body: access?.body ?? dashboardActionErrorText(params.error),
      ...(access?.actionUrl
        ? { actionUrl: access.actionUrl, actionLabel: access.actionLabel }
        : {}),
    };
  }

  switch (params.notice) {
    case "review_pause_saved":
      return {
        tone: "success",
        title: "Review pause saved",
        body: "Review pause settings were updated.",
      };
    case "workspace_memory_settings_saved":
      return {
        tone: "success",
        title: "Memory settings saved",
        body: "Memory confirmation settings were updated for every repository in this workspace.",
      };
    case "workspace_review_settings_saved":
      return {
        tone: "success",
        title: "Settings saved",
        body: "Workspace review settings were updated for every repository.",
      };
    case "workspace_access_rights_saved":
      return {
        tone: "success",
        title: "Access rights saved",
        body: "Provider management access was updated for this workspace.",
      };
    case "sync_requested":
      return {
        tone: "success",
        title: "Repository scan started",
        body: "ReviewRouter is scanning GitHub again. The repository list updates automatically when the scan finishes.",
      };
    case "sync_already_requested":
      return {
        tone: "accent",
        title: "Repository scan already requested",
        body: "A repository scan was requested in the last minute. The repository list updates automatically when it finishes.",
      };
    case "repository_access_refreshed":
      return {
        tone: "success",
        title: "Access refreshed",
        body: "GitHub repository access was refreshed for your account.",
      };
    case "org_ruleset_queued":
      return {
        tone: "success",
        title: "Org-wide setup queued",
        body: "Organization-wide required workflow setup was queued.",
      };
    case "memory_saved":
      return {
        tone: "success",
        title: "Memory saved",
        body: "Memory was saved after policy and safety checks.",
      };
    case "memory_suggestion_confirmed":
      return {
        tone: "success",
        title: "Suggestion approved",
        body: "Suggested memory was confirmed and queued for retrieval indexing.",
      };
    case "memory_suggestion_rejected":
      return {
        tone: "success",
        title: "Suggestion rejected",
        body: "Suggested memory was rejected and will not be used in runtime context.",
      };
    case "memory_disabled":
      return {
        tone: "success",
        title: "Memory disabled",
        body: "Memory was disabled and queued for removal from retrieval.",
      };
    case "memory_deleted":
      return {
        tone: "success",
        title: "Memory deleted",
        body: "Memory was deleted and queued for removal from retrieval.",
      };
    case "memory_duplicate":
      return {
        tone: "accent",
        title: "Duplicate skipped",
        body: "A matching active memory already exists, so nothing was changed.",
      };
    case "memory_already_confirmed":
    case "memory_already_rejected":
    case "memory_already_disabled":
    case "memory_already_deleted":
    case "memory_noop":
      return {
        tone: "accent",
        title: "Memory unchanged",
        body: "Memory state was already up to date.",
      };
    case "outbox_retry_queued":
      return {
        tone: "success",
        title: "Retry queued",
        body: "Failed background event was queued for retry.",
      };
    case "outbox_retry_not_found":
    case "outbox_retry_not_dead_letter":
      return {
        tone: "warning",
        title: "Retry skipped",
        body: "The background event could not be manually retried in its current state.",
      };
    case "hosted_pool_account_added":
      return {
        tone: "success",
        title: "ChatGPT connected",
        body: "ReviewRouter detected the login. This account is ready for reviews. The session is encrypted on the server and never sent to the browser.",
      };
    case "hosted_pool_account_paused":
      return {
        tone: "success",
        title: "Account paused",
        body: "Reviews will skip this ChatGPT until you use it again.",
      };
    case "hosted_pool_account_resumed":
      return {
        tone: "success",
        title: "Account ready again",
        body: "This ChatGPT is back in line for reviews.",
      };
    case "hosted_pool_account_updated":
      return {
        tone: "success",
        title: "Account updated",
        body: "ReviewRouter saved the change. Sessions stay encrypted on the server and are never sent to the browser.",
      };
    case "hosted_pool_account_removed":
      return {
        tone: "success",
        title: "Account removed",
        body: "This ChatGPT is no longer in the pool. You cannot add this same ChatGPT later.",
      };
    default:
      return {
        tone: "success",
        title: "Action complete",
        body: "Dashboard action completed.",
      };
  }
}

function dashboardActionErrorText(error: string): string {
  switch (error) {
    case "dashboard_action_stale":
      return "The dashboard was updated while this page was open. Refresh the page, then try again.";
    case "dashboard_action_failed":
      return "The dashboard could not complete this action. Refresh and try again.";
    case "dashboard_mutation_requires_sign_in":
      return "Sign in with GitHub before changing repository setup.";
    case "workspace_mutation_forbidden":
      return "Your GitHub user is not an owner/admin for this workspace.";
    case "repository_mutation_forbidden":
      return "Your GitHub user needs write, maintain, or admin access on this repository.";
    case "operation_already_running":
      return "Another setup or sync operation is already running. Try again shortly.";
    case "rate_limited":
      return "Too many dashboard requests for this resource. Wait a bit before retrying.";
    case "invalid_form":
      return "The submitted form is invalid. Refresh the dashboard and try again.";
    case "entitlement_denied":
      return "This workspace plan does not allow that action.";
    case "memory_not_found":
      return "Memory was not found or was already changed.";
    case "memory_safety_blocked":
      return "Memory was blocked by safety checks.";
    case "memory_active_item_quota_exceeded":
    case "memory_pending_suggestion_quota_exceeded":
      return "This workspace hit the memory quota for this beta.";
    case "contains_code_block":
    case "contains_diff_hunk":
    case "contains_large_stacktrace":
    case "contains_prompt_injection":
    case "contains_secret_like_text":
    case "too_long":
      return "Memory text did not pass safety and shape checks.";
    case "hosted_pool_device_login_in_flight":
      return "A ChatGPT sign-in is already waiting for this workspace. Finish or wait for it to expire.";
    case "hosted_pool_device_login_expired":
      return "That ChatGPT sign-in expired. Start a new one from the dashboard.";
    case "hosted_pool_device_login_denied":
      return "ChatGPT sign-in was denied. Start a new one if you still want to enroll this account.";
    case "hosted_pool_device_login_artifact_invalid":
    case "hosted_codex_auth_json_invalid":
    case "hosted_account_auth_file_invalid":
      return "The ChatGPT session could not be imported. Start a new sign-in or upload a fresh auth.json.";
    case "hosted_pool_device_login_provider_unavailable":
      return "ChatGPT sign-in is temporarily unavailable. Try again shortly, or upload auth.json.";
    case "hosted_account_subject_already_enrolled":
      return "This ChatGPT is already on the list, or it was removed and cannot be added again.";
    default:
      return "The dashboard action could not be completed.";
  }
}
