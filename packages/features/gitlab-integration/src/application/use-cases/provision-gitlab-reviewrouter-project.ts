import type { Clock } from "@reviewrouter/shared";
import type { GitLabInstallationPort } from "../ports/gitlab-installation-port";
import {
  buildGitLabCiConfigPath,
  buildGitLabInstallPlan,
  buildGitLabReviewRouterVariables,
  buildGitLabSetupBranchName,
  isReviewRouterManagedCiConfigPath,
  normalizeOptionalCiConfigPath,
  renderGitLabReviewRouterSetupInclude,
  type GitLabCiVariableSpec,
  type GitLabCiVariableTarget,
  type GitLabInstallPlan,
} from "../../domain/gitlab-installation";

export type ProvisionGitLabReviewRouterProjectDependencies = {
  readonly installation: GitLabInstallationPort;
  readonly clock: Clock;
};

export async function provisionGitLabReviewRouterProject(
  input: {
    readonly projectId: string;
    readonly controlProjectPath: string;
    readonly controlProjectConfigPath?: string | undefined;
    readonly controlProjectRef?: string | undefined;
    readonly reviewRouterApiBaseUrl: string;
    readonly idTokenAudience: string;
    readonly variableTarget?: GitLabCiVariableTarget | undefined;
    readonly reviewToken?: string | undefined;
    /** Runs once the install is proven safe, right before the first write. */
    readonly beforeApply?: (() => Promise<void>) | undefined;
    /** Creates one project-scoped publisher only after CI validation succeeds. */
    readonly prepareReviewToken?: (() => Promise<string>) | undefined;
    /** Creates a project-scoped encrypted credential after CI validation. */
    readonly prepareEncryptedReviewKey?: (() => Promise<string>) | undefined;
  },
  dependencies: ProvisionGitLabReviewRouterProjectDependencies,
): Promise<
  | {
      readonly mode: "ci_config_path";
      readonly ciConfigPath: string;
      readonly variablesConfigured: number;
    }
  | {
      readonly mode: "setup_merge_request";
      readonly reason: Extract<
        GitLabInstallPlan,
        { mode: "setup_merge_request" }
      >["reason"];
      readonly mergeRequestIid: string;
      readonly mergeRequestUrl: string;
      readonly variablesConfigured: number;
      readonly lintErrors: readonly string[];
    }
  | {
      readonly mode: "already_configured";
      readonly variablesConfigured: number;
    }
  | {
      readonly mode: "skipped";
      readonly reason: Extract<
        GitLabInstallPlan,
        { mode: "skipped" }
      >["reason"];
      readonly lintErrors: readonly string[];
    }
> {
  const project = await dependencies.installation.getProjectSettings({
    projectId: input.projectId,
  });
  const desiredCiConfigPath = buildGitLabCiConfigPath({
    controlProjectPath: input.controlProjectPath,
    configPath: input.controlProjectConfigPath,
    ref: input.controlProjectRef,
  });
  const setupIncludeContent = renderGitLabReviewRouterSetupInclude({
    controlProjectPath: input.controlProjectPath,
    configPath: input.controlProjectConfigPath,
    ref: input.controlProjectRef,
  });
  const variables = input.variableTarget
    ? buildGitLabReviewRouterVariables({
        target: input.variableTarget,
        apiBaseUrl: input.reviewRouterApiBaseUrl,
        idTokenAudience: input.idTokenAudience,
        reviewToken: input.reviewToken,
      })
    : [];
  const prepareVariables = async (): Promise<
    readonly GitLabCiVariableSpec[]
  > => {
    if (input.prepareReviewToken || input.prepareEncryptedReviewKey) {
      if (
        input.beforeApply ||
        input.reviewToken ||
        (input.prepareReviewToken && input.prepareEncryptedReviewKey) ||
        input.variableTarget?.kind !== "project" ||
        input.variableTarget.id !== project.projectId ||
        !project.canEditProjectSettings
      ) {
        throw new Error("gitlab_project_publisher_precondition_failed");
      }
      const secret = await (input.prepareEncryptedReviewKey ??
        input.prepareReviewToken)!();
      if (!secret.trim()) throw new Error("gitlab_review_token_missing");
      return buildGitLabReviewRouterVariables({
        target: input.variableTarget,
        apiBaseUrl: input.reviewRouterApiBaseUrl,
        idTokenAudience: input.idTokenAudience,
        ...(input.prepareEncryptedReviewKey
          ? { credentialKey: secret }
          : { reviewToken: secret }),
      });
    }
    await input.beforeApply?.();
    return variables;
  };
  const existingCiConfigPath = normalizeOptionalCiConfigPath(
    project.ciConfigPath,
  );
  const runsManagedConfig =
    existingCiConfigPath !== null &&
    isReviewRouterManagedCiConfigPath({
      existingCiConfigPath,
      desiredCiConfigPath,
    });
  if (runsManagedConfig && !project.canEditProjectSettings) {
    // The project already runs the control file: a merge request into the root
    // pipeline file would never be used, so only the variables are refreshed.
    const lint = await dependencies.installation.lintCiConfig({
      projectId: project.projectId,
      content: setupIncludeContent,
      ref: project.defaultBranch,
    });
    if (!lint.valid) {
      return {
        mode: "skipped",
        reason: "ci_lint_invalid",
        lintErrors: lint.errors,
      };
    }
    const preparedVariables = await prepareVariables();
    await configureVariables({
      installation: dependencies.installation,
      variables: preparedVariables,
    });
    return {
      mode: "already_configured",
      variablesConfigured: preparedVariables.length,
    };
  }
  const canAttemptCiConfigPath =
    project.canEditProjectSettings &&
    (!existingCiConfigPath ||
      isReviewRouterManagedCiConfigPath({
        existingCiConfigPath,
        desiredCiConfigPath,
      }));
  const lintResult = canAttemptCiConfigPath
    ? await dependencies.installation.lintCiConfig({
        projectId: project.projectId,
        content: setupIncludeContent,
        ref: project.defaultBranch,
      })
    : undefined;

  const plan = buildGitLabInstallPlan({
    project,
    desiredCiConfigPath,
    setupIncludeContent,
    sourceBranch: buildGitLabSetupBranchName({
      projectId: project.projectId,
      now: dependencies.clock.now(),
    }),
    variables,
    lintResult,
  });

  if (plan.mode === "skipped") {
    return {
      mode: "skipped",
      reason: plan.reason,
      lintErrors: plan.lintErrors,
    };
  }

  // Prove the setup merge request can be built before any variable is written:
  // a refused setup must not leave the review token in a project.
  const validation =
    plan.mode === "setup_merge_request"
      ? await dependencies.installation.validateSetupMergeRequest({
          projectId: plan.projectId,
          targetBranch: plan.targetBranch,
          files: plan.files,
        })
      : undefined;
  if (validation?.status === "invalid") {
    return {
      mode: "skipped",
      reason: validation.reason,
      lintErrors: validation.lintErrors,
    };
  }

  const preparedVariables = await prepareVariables();
  await configureVariables({
    installation: dependencies.installation,
    variables: preparedVariables,
  });

  if (validation?.status === "unchanged") {
    return {
      mode: "already_configured",
      variablesConfigured: preparedVariables.length,
    };
  }

  if (plan.mode === "ci_config_path") {
    await dependencies.installation.updateProjectCiConfigPath({
      projectId: plan.projectId,
      ciConfigPath: plan.ciConfigPath,
    });
    return {
      mode: "ci_config_path",
      ciConfigPath: plan.ciConfigPath,
      variablesConfigured: preparedVariables.length,
    };
  }

  if (validation?.status !== "ready") {
    throw new Error("gitlab_setup_snapshot_missing");
  }
  const mergeRequest = await dependencies.installation.createSetupMergeRequest({
    projectId: plan.projectId,
    sourceBranch: plan.sourceBranch,
    targetBranch: plan.targetBranch,
    title: plan.title,
    description: plan.description,
    prepared: validation.prepared,
  });
  return {
    mode: "setup_merge_request",
    reason: plan.reason,
    mergeRequestIid: mergeRequest.iid,
    mergeRequestUrl: mergeRequest.webUrl,
    variablesConfigured: preparedVariables.length,
    lintErrors: plan.lintErrors,
  };
}

async function configureVariables(input: {
  readonly installation: GitLabInstallationPort;
  readonly variables: readonly GitLabCiVariableSpec[];
}): Promise<void> {
  for (const variable of input.variables) {
    await input.installation.upsertCiVariable({ variable });
  }
}
