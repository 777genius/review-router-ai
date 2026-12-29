export type GitLabReviewSetupStatus =
  | "active"
  | "pending"
  | "paused"
  | "needs_attention"
  | "unknown";

const setupRepairs = {
  gitlab_access_unavailable: {
    label: "GitLab access unavailable",
    detail:
      "Reconnect your GitLab account with API access, then recheck this project.",
  },
  gitlab_installation_inactive: {
    label: "GitLab installation inactive",
    detail:
      "Ask a workspace admin to restore the GitLab installation, then recheck this project.",
  },
  gitlab_runtime_unsupported: {
    label: "Review image unsupported",
    detail:
      "Ask the ReviewRouter operator to update the managed branch to a supported image, then recheck setup.",
  },
} as const;
type SetupIssue = keyof typeof setupRepairs;

const runnerHelp =
  "If the review job stays pending, open it in GitLab. Check that a runner for this project is online, unpaused, allowed to run jobs on the protected review branch and matches the job tags.";

export type GitLabReviewSuccess = Readonly<{
  url: string;
  confirmedAt: Date;
  /** Only true when the complete current policy has been independently matched. */
  currentConfiguration: boolean;
  /** False when a later execution has superseded this publication. */
  currentGeneration: boolean;
}>;

export type GitLabReviewPresentation = Readonly<{
  status:
    | "needs_attention"
    | "paused"
    | "pending"
    | "ready"
    | "verified"
    | "unknown";
  reason: string;
  setupIssue?: SetupIssue;
  action:
    | "repair"
    | "resume"
    | "check_status"
    | "open_merge_request"
    | "view_result";
  label: string;
  detail: string;
  runnerHelp?: string;
  latestSuccess?: GitLabReviewSuccess;
  evidenceUnavailable?: true;
  latestRun?: Readonly<{
    execution: string;
    completion: string | null;
    updatedAt: Date;
  }> | null;
}>;

/** One display policy shared by the setup wizard, repository row and filter.
 * Installation proves admission, not that a runner or model has succeeded. */
export function presentGitLabReview(
  input: Readonly<{
    setupStatus: GitLabReviewSetupStatus;
    setupIssue?: SetupIssue | undefined;
    configurationReady?:
      | boolean
      | "incompatible"
      | "resave_required"
      | "account_unavailable"
      | undefined;
    latestSuccess?: GitLabReviewSuccess | null | undefined;
    evidenceUnavailable?: boolean;
    latestRun?: GitLabReviewPresentation["latestRun"];
  }>,
): GitLabReviewPresentation {
  const known = {
    ...(input.evidenceUnavailable
      ? { evidenceUnavailable: true as const }
      : {}),
    ...(input.latestSuccess ? { latestSuccess: input.latestSuccess } : {}),
    ...(input.latestRun ? { latestRun: input.latestRun } : {}),
  };
  if (input.setupStatus === "needs_attention" && input.setupIssue)
    return {
      ...known,
      status: "needs_attention",
      reason: input.setupIssue,
      setupIssue: input.setupIssue,
      action: "repair",
      ...setupRepairs[input.setupIssue],
    };
  if (input.setupStatus === "needs_attention")
    return {
      ...known,
      status: "needs_attention",
      reason: "integration_needs_attention",
      action: "repair",
      label: "Setup needs attention",
      detail:
        "Check the connection, managed branch and publisher before starting another review.",
    };
  if (input.setupStatus === "paused")
    return {
      ...known,
      status: "paused",
      reason: "reviews_paused",
      action: "resume",
      label: "Reviews paused",
      detail:
        "The integration is configured. Resume reviews to allow new merge requests.",
    };
  if (input.setupStatus === "unknown")
    return {
      ...known,
      status: "unknown",
      reason: "setup_status_unavailable",
      action: "check_status",
      label: "Status unavailable",
      detail:
        "Check status again. Existing setup and known results are preserved.",
    };
  if (input.setupStatus === "pending")
    return {
      ...known,
      status: "pending",
      reason: "admission_pending",
      action: "check_status",
      label: "Activation pending",
      detail: "Setup is saved; review admission still needs confirmation.",
    };
  if (input.configurationReady === undefined)
    return {
      ...known,
      status: "unknown",
      reason: "configuration_status_unavailable",
      action: "check_status",
      label: "Model status unavailable",
      detail:
        "Setup is saved. Check model and account availability before starting a review.",
    };
  if (input.configurationReady === "resave_required")
    return {
      ...known,
      status: "needs_attention",
      reason: "configuration_resave_required",
      action: "repair",
      label: "Review configuration needs attention",
      detail: "Check the saved model and account in project settings.",
    };
  if (input.configurationReady === "incompatible")
    return {
      ...known,
      status: "needs_attention",
      reason: "provider_incompatible",
      action: "repair",
      label: "Provider incompatible with GitLab reviews",
      detail:
        "Choose an Account Gateway model for this project. Other repositories can keep their workspace default.",
    };
  if (input.configurationReady === "account_unavailable")
    return {
      ...known,
      status: "needs_attention",
      reason: "account_unavailable",
      action: "repair",
      label: "Selected model unavailable",
      detail: "Check workspace access to the selected account and its model.",
    };
  if (input.configurationReady === false)
    return {
      ...known,
      status: "needs_attention",
      reason: "configuration_required",
      action: "repair",
      label: "Review configuration required",
      detail: "Select an available model and account before starting a review.",
    };
  if (
    input.latestSuccess?.currentConfiguration &&
    input.latestSuccess.currentGeneration === true &&
    !input.evidenceUnavailable
  )
    return {
      ...known,
      status: "verified",
      reason: "publication_confirmed",
      action: "view_result",
      runnerHelp,
      label: "Review verified",
      detail:
        "A completed review was successfully published with the current configuration.",
    };
  return {
    ...known,
    status: "ready",
    reason: input.evidenceUnavailable
      ? "publication_evidence_unavailable"
      : input.latestSuccess && input.latestSuccess.currentGeneration !== true
        ? "latest_generation_unverified"
        : input.latestSuccess
          ? "current_configuration_unverified"
          : "awaiting_first_review",
    action: "open_merge_request",
    runnerHelp,
    label: "Ready for a review",
    detail: input.evidenceUnavailable
      ? "Setup is ready. Publication evidence is temporarily unavailable."
      : input.latestSuccess && input.latestSuccess.currentGeneration !== true
        ? "A previous review succeeded. The latest review has not been verified."
        : input.latestSuccess
          ? "A previous review succeeded. The current configuration has not been verified."
          : "Open a merge request to verify the runner, model and publication.",
  };
}

/** Protected GitLab dispatch uses the Gateway reviewer plan exclusively. */
export function isGitLabReviewConfigurationCompatible(
  configuration: Readonly<{
    providers: readonly Readonly<{ authMode: string }>[];
  }>,
): boolean {
  return (
    configuration.providers.length > 0 &&
    configuration.providers.every(
      (provider) => provider.authMode === "codex_account_gateway",
    )
  );
}

/** A failed read and a successful read with no policy need different actions. */
export function gitLabReviewConfigurationState(
  configuration:
    | Parameters<typeof isGitLabReviewConfigurationCompatible>[0]
    | "resave_required"
    | null
    | undefined,
  accountReady: boolean | undefined,
):
  | boolean
  | "incompatible"
  | "account_unavailable"
  | "resave_required"
  | undefined {
  if (configuration === undefined || configuration === "resave_required")
    return configuration;
  if (!configuration?.providers.length) return false;
  if (!isGitLabReviewConfigurationCompatible(configuration))
    return "incompatible";
  return accountReady === false ? "account_unavailable" : accountReady;
}
