import {
  prepareGitLabProjectPublisher,
  provisionGitLabReviewRouterProject,
  type GitLabInstallationGateway,
  type GitLabInstallationPort,
  type GitLabProjectServiceAccounts,
  type GitLabPublisherJournal,
} from "@reviewrouter/features-gitlab-integration";
import type { GitLabConnectionLease } from "@reviewrouter/features-auth/gitlab-connection";
import type { PrismaGitLabInstallationInventory } from "./gitlab-installation-inventory";
import type { GitLabPublisherResumeJournal } from "./gitlab-project-publisher-journal";
import type { PrismaGitLabPublisherJournal } from "./gitlab-project-publisher-journal";
import { rotateGitLabProjectPublisher } from "./gitlab-project-publisher-rotation";

type Inventory = Pick<
  PrismaGitLabInstallationInventory,
  "requestStartedAt" | "assertProjectsNotOwned" | "record"
>;

/** Recheck the selected ID and suspend only this owner's receipt on a definitive denial. */
export async function checkGitLabAccountProjectAccess(
  input: {
    readonly projectId: string;
    readonly workspaceId: string;
    readonly lease: GitLabConnectionLease;
  },
  dependencies: {
    readonly gateway: Pick<
      GitLabInstallationGateway,
      "resolveSelectedAccountProject"
    >;
    readonly journal: Pick<
      GitLabPublisherResumeJournal,
      "capturePermissionReceipt" | "suspendForPermissionLoss"
    >;
    readonly assertCurrent: () => Promise<void>;
  },
) {
  const { lease } = input;
  if (lease.scope !== "api") throw new Error("gitlab_setup_consent_required");
  await dependencies.assertCurrent();
  const identity = {
    projectId: input.projectId,
    workspaceId: input.workspaceId,
    userId: lease.userId,
    authorizationId: lease.authorizationId,
    authorizationRevision: lease.revision,
  };
  const receipt = await dependencies.journal.capturePermissionReceipt(identity);
  try {
    const selected = await dependencies.gateway.resolveSelectedAccountProject({
      projectId: input.projectId,
      externalUserId: lease.externalUserId,
    });
    await dependencies.assertCurrent();
    return selected;
  } catch (error) {
    if (
      error instanceof Error &&
      [
        "gitlab_project_permission_required",
        "gitlab_project_archived",
        "gitlab_api_error_403",
        "gitlab_api_error_404",
      ].includes(error.message)
    ) {
      await dependencies.assertCurrent();
      await dependencies.journal.suspendForPermissionLoss({
        ...identity,
        receipt,
      });
      throw new Error(
        error.message === "gitlab_project_archived"
          ? "gitlab_project_archived"
          : "gitlab_project_permission_required",
        { cause: error },
      );
    }
    throw error;
  }
}

/** One selected project, one project-owned publisher and no group variables. */
export async function installGitLabAccountProject(
  input: {
    readonly workspaceId: string;
    readonly projectId: string;
    readonly lease: GitLabConnectionLease;
    readonly controlProjectPath: string;
    readonly legacyControlProjectPath?: string | undefined;
    readonly controlProjectConfigPath?: string | undefined;
    readonly controlProjectRef?: string | undefined;
    readonly apiBaseUrl: string;
    readonly audience: string;
  },
  dependencies: {
    readonly gateway: GitLabInstallationGateway;
    readonly accounts: GitLabProjectServiceAccounts;
    readonly journal: GitLabPublisherJournal &
      GitLabPublisherResumeJournal &
      Pick<
        PrismaGitLabPublisherJournal,
        | "beginRotation"
        | "recordRotationToken"
        | "recordRotationFile"
        | "completeRotation"
      >;
    readonly inventory: Inventory;
    readonly assertCurrent: () => Promise<void>;
    readonly now: () => Date;
  },
) {
  const { lease } = input;
  const selected = await checkGitLabAccountProjectAccess(input, dependencies);
  const requestedAt = await dependencies.inventory.requestStartedAt();
  // Use a project-specific installation key. The existing snapshot routine
  // therefore cannot deselect projects installed by another selection.
  const namespacePath = selected.fullName;
  const resumeIdentity = {
    projectId: selected.projectId,
    fullName: selected.fullName,
    workspaceId: input.workspaceId,
    userId: lease.userId,
    authorizationId: lease.authorizationId,
    authorizationRevision: lease.revision,
  };
  const reusable = await dependencies.journal.findReusable(resumeIdentity);
  await dependencies.inventory.assertProjectsNotOwned({
    workspaceId: input.workspaceId,
    sourceBaseUrl: "https://gitlab.com",
    namespacePath,
    projects: [selected],
    ...(reusable?.recordedFullName
      ? { expectedInstallationId: reusable.installationId }
      : {}),
  });
  if (reusable) {
    const validation: { publisher?: { expiresAt: Date; encrypted: boolean } } =
      {};
    const validatePublisher = (controlProjectPath: string) =>
      dependencies.gateway.assertExistingProjectPublisher({
        projectId: selected.projectId,
        accountId: reusable.accountId,
        tokenId: reusable.tokenId,
        controlProjectPath,
        controlProjectConfigPath: input.controlProjectConfigPath,
        controlProjectRef: input.controlProjectRef,
        apiBaseUrl: input.apiBaseUrl,
        audience: input.audience,
        now: dependencies.now(),
        onPublisherValidated: (value) => {
          validation.publisher = value;
        },
      });
    let pending: Awaited<ReturnType<typeof validatePublisher>>;
    try {
      pending = await validatePublisher(input.controlProjectPath);
    } catch (error) {
      if (
        !input.legacyControlProjectPath ||
        !(error instanceof Error) ||
        error.message !== "gitlab_project_setup_repair_required"
      )
        throw error;
      await dependencies.assertCurrent();
      pending = await validatePublisher(input.legacyControlProjectPath);
    }
    await dependencies.assertCurrent();
    if (pending) {
      return {
        installationId: reusable.installationId,
        result: {
          mode: "setup_merge_request" as const,
          reason: "project_has_own_ci_config" as const,
          mergeRequestIid: pending.iid,
          mergeRequestUrl: pending.webUrl,
          variablesConfigured: 3,
          lintErrors: [],
        },
      };
    }
    const result = {
      mode: "already_configured" as const,
      variablesConfigured: 3,
    };
    // Reconcile setup_pr_open after the setup MR is merged. Publish the
    // inventory and the validated receipt atomically, without new GitLab writes.
    const inventory = await dependencies.inventory.record({
      workspaceId: input.workspaceId,
      installedByUserId: lease.userId,
      sourceBaseUrl: "https://gitlab.com",
      namespacePath,
      sourceKind: "project",
      ...(reusable.recordedFullName
        ? {
            renameInstallation: {
              id: reusable.installationId,
              oldNamespacePath: reusable.recordedFullName,
            },
          }
        : {}),
      requestStartedAt: requestedAt,
      selectedProjects: [selected],
      provision: {
        protocolVersion: 1,
        requested: 1,
        succeeded: 1,
        failed: 0,
        sharedVariablesConfigured: 0,
        results: [
          { projectId: selected.projectId, status: "fulfilled", result },
        ],
      },
      finalize: async (tx, installationId) => {
        if (installationId !== reusable.installationId) {
          throw new Error("gitlab_project_setup_repair_required");
        }
        await dependencies.journal.resume(
          { ...resumeIdentity, receipt: reusable },
          tx,
        );
      },
    });
    if (
      validation.publisher?.encrypted &&
      validation.publisher.expiresAt.getTime() - dependencies.now().getTime() <=
        7 * 86_400_000
    ) {
      await rotateGitLabProjectPublisher(
        { ...resumeIdentity, ...reusable },
        dependencies,
      );
    }
    return { result, installationId: inventory.installationId };
  }
  let attemptId: string | undefined;
  const gateway = dependencies.gateway;
  const installation: GitLabInstallationPort = {
    listGroupProjects: (value) => gateway.listGroupProjects(value),
    getProjectSettings: (value) => gateway.getProjectSettings(value),
    getProjectSettingsByPathOrId: (value) =>
      gateway.getProjectSettingsByPathOrId(value),
    lintCiConfig: (value) => gateway.lintCiConfig(value),
    updateProjectCiConfigPath: (value) =>
      gateway.updateProjectCiConfigPath(value),
    // Automatic installs are create-only. Never overwrite an existing token.
    upsertCiVariable: ({ variable }) =>
      gateway.createProjectReviewVariable(variable),
    validateSetupMergeRequest: (value) =>
      gateway.validateSetupMergeRequest(value),
    createSetupMergeRequest: (value) => gateway.createSetupMergeRequest(value),
  };
  try {
    const result = await provisionGitLabReviewRouterProject(
      {
        projectId: selected.projectId,
        controlProjectPath: input.controlProjectPath,
        controlProjectConfigPath: input.controlProjectConfigPath,
        controlProjectRef: input.controlProjectRef,
        reviewRouterApiBaseUrl: input.apiBaseUrl,
        idTokenAudience: input.audience,
        variableTarget: { kind: "project", id: selected.projectId },
        prepareEncryptedReviewKey: async () => {
          const prepared = await prepareGitLabProjectPublisher(
            {
              projectId: selected.projectId,
              workspaceId: input.workspaceId,
              userId: lease.userId,
              authorizationId: lease.authorizationId,
              authorizationRevision: lease.revision,
              now: dependencies.now(),
            },
            {
              provider: {
                assertProjectReviewVariablesAbsent: (projectId) =>
                  gateway.assertProjectReviewVariablesAbsent(projectId),
                createAccount: (value) =>
                  dependencies.accounts.createAccount(value),
                addDeveloper: (value) =>
                  dependencies.accounts.addDeveloper(value),
                createToken: (value) =>
                  dependencies.accounts.createToken(value),
              },
              journal: dependencies.journal,
              assertCurrent: dependencies.assertCurrent,
            },
          );
          attemptId = prepared.attemptId;
          return gateway.createEncryptedProjectPublisher({
            projectId: selected.projectId,
            accountId: prepared.accountId,
            tokenId: prepared.tokenId,
            token: prepared.token,
          });
        },
      },
      { installation, clock: { now: dependencies.now } },
    );
    if (result.mode === "skipped") return { result, installationId: null };
    if (!attemptId) throw new Error("gitlab_project_setup_receipt_missing");
    const completedAttempt = attemptId;
    await dependencies.assertCurrent();
    const inventory = await dependencies.inventory.record({
      workspaceId: input.workspaceId,
      installedByUserId: lease.userId,
      sourceBaseUrl: "https://gitlab.com",
      namespacePath,
      sourceKind: "project",
      requestStartedAt: requestedAt,
      selectedProjects: [selected],
      provision: {
        protocolVersion: 1,
        requested: 1,
        succeeded: 1,
        failed: 0,
        sharedVariablesConfigured: 0,
        results: [
          { projectId: selected.projectId, status: "fulfilled", result },
        ],
      },
      finalize: (tx) =>
        dependencies.journal.completeInstallation(
          { ...resumeIdentity, attemptId: completedAttempt },
          tx,
        ),
    });
    return { result, installationId: inventory.installationId };
  } catch (error) {
    if (attemptId) {
      try {
        await dependencies.journal.requireRepair(attemptId);
      } catch {
        /* retain pending phase */
      }
    }
    throw error;
  }
}
