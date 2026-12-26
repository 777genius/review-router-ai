import {
  buildGitLabReviewRouterVariables,
  prepareProtectedGitLabPublisher,
  rotateProtectedGitLabPublisher,
  type GitLabInstallationGateway,
  type GitLabProjectServiceAccounts,
  type GitLabManagedReviewBranchGateway,
  type GitLabPublisherJournal,
} from "@reviewrouter/features-gitlab-integration";
import type { GitLabConnectionLease } from "@reviewrouter/features-auth/gitlab-connection";
import { checkGitLabAccountProjectAccess } from "./gitlab-project-access";
import { assertGitLabWorkspaceActive } from "./gitlab-namespace-workspace";
import type { PrismaGitLabInstallationInventory } from "./gitlab-installation-inventory";
import type {
  GitLabPublisherResumeJournal,
  PrismaGitLabPublisherJournal,
} from "./gitlab-project-publisher-journal";
import type { PrismaGitLabProtectedPublisherCredentialWriter } from "./gitlab-protected-publisher-credential";
import type { PrismaGitLabProjectWebhookProvisioner } from "./gitlab-project-webhook-provisioner";
import { ensureGitLabManagedReviewBranch } from "./gitlab-managed-review-branch";

/** A protected root job and server-held project bot; never writes a token to CI. */
export async function installProtectedGitLabAccountProject(
  input: {
    readonly workspaceId: string;
    readonly projectId: string;
    readonly sourceBaseUrl: string;
    readonly lease: GitLabConnectionLease;
    readonly runtimeImage: string;
    readonly trustedRuntimeImages?: readonly string[] | undefined;
    readonly apiBaseUrl: string;
    readonly audience: string;
    readonly runnerTag?: string | undefined;
  },
  dependencies: {
    readonly gateway: GitLabInstallationGateway;
    readonly accounts: GitLabProjectServiceAccounts;
    readonly branch: GitLabManagedReviewBranchGateway;
    readonly journal: GitLabPublisherJournal &
      GitLabPublisherResumeJournal &
      Pick<
        PrismaGitLabPublisherJournal,
        | "beginRotation"
        | "recordRotationToken"
        | "recordRotationFile"
        | "completeRotation"
        | "readManagedBranch"
        | "claimManagedBranch"
        | "advanceManagedBranch"
      >;
    readonly credentials: Pick<
      PrismaGitLabProtectedPublisherCredentialWriter,
      "save" | "readForSetup" | "assertConfigured" | "replace"
    >;
    readonly inventory: Pick<
      PrismaGitLabInstallationInventory,
      "requestStartedAt" | "assertProjectsNotOwned" | "record"
    >;
    readonly webhook: Pick<PrismaGitLabProjectWebhookProvisioner, "ensure">;
    readonly assertCurrent: () => Promise<void>;
    readonly now: () => Date;
  },
) {
  const { lease } = input;
  dependencies.credentials.assertConfigured();
  const apiUrl = new URL(input.apiBaseUrl);
  const loopback =
    apiUrl.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(apiUrl.hostname);
  if (
    (apiUrl.protocol !== "https:" && !loopback) ||
    apiUrl.username ||
    apiUrl.password ||
    apiUrl.search ||
    apiUrl.hash
  )
    throw new Error("gitlab_reviewrouter_api_url_invalid");
  const variables = buildGitLabReviewRouterVariables({
    target: { kind: "project", id: input.projectId },
    apiBaseUrl: input.apiBaseUrl,
    idTokenAudience: input.audience,
  });
  const selected = await checkGitLabAccountProjectAccess(input, dependencies);
  const requestedAt = await dependencies.inventory.requestStartedAt();
  const identity = {
    projectId: selected.projectId,
    fullName: selected.fullName,
    workspaceId: input.workspaceId,
    userId: lease.userId,
    authorizationId: lease.authorizationId,
    authorizationRevision: lease.revision,
  };
  const reusable = await dependencies.journal.findReusable(identity);
  await dependencies.inventory.assertProjectsNotOwned({
    workspaceId: input.workspaceId,
    sourceBaseUrl: input.sourceBaseUrl,
    namespacePath: selected.fullName,
    projects: [selected],
    ...(reusable?.recordedFullName
      ? { expectedInstallationId: reusable.installationId }
      : {}),
  });
  const base = await dependencies.gateway.inspectManagedReviewBranchBase({
    projectId: selected.projectId,
    fullName: selected.fullName,
    runtimeImage: input.runtimeImage,
    runnerTag: input.runnerTag,
  });
  const ensureBranch = async () => {
    const publisher = await dependencies.journal.findReusable(identity);
    if (!publisher) throw new Error("gitlab_project_setup_repair_required");
    await ensureGitLabManagedReviewBranch(
      {
        ...identity,
        ...publisher,
        runtimeImage: input.runtimeImage,
        trustedRuntimeImages: input.trustedRuntimeImages,
        runnerTag: input.runnerTag,
        ...base,
      },
      {
        journal: dependencies.journal,
        branch: dependencies.branch,
        installation: dependencies.gateway,
        assertCurrent: dependencies.assertCurrent,
      },
    );
  };
  const result = {
    mode: "already_configured" as const,
    variablesConfigured: 2,
  };
  const record = async (
    finalize: NonNullable<
      Parameters<PrismaGitLabInstallationInventory["record"]>[0]["finalize"]
    >,
    renameInstallation?: {
      readonly id: string;
      readonly oldNamespacePath: string;
    },
  ) => {
    await dependencies.assertCurrent();
    return dependencies.inventory.record({
      workspaceId: input.workspaceId,
      installedByUserId: lease.userId,
      sourceBaseUrl: input.sourceBaseUrl,
      namespacePath: selected.fullName,
      sourceKind: "project",
      requestStartedAt: requestedAt,
      selectedProjects: [selected],
      ...(renameInstallation ? { renameInstallation } : {}),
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
        // A deletion may have started while GitLab was being configured.
        await assertGitLabWorkspaceActive(tx, input.workspaceId);
        await finalize(tx, installationId);
      },
    });
  };
  if (reusable) {
    const credential = await dependencies.credentials.readForSetup({
      provisioningId: reusable.attemptId,
      projectId: selected.projectId,
      workspaceId: input.workspaceId,
      userId: lease.userId,
      authorizationId: lease.authorizationId,
      authorizationRevision: lease.revision,
      accountId: reusable.accountId,
      tokenId: reusable.tokenId,
    });
    await dependencies.gateway.assertProtectedProjectPublisher({
      projectId: selected.projectId,
      accountId: reusable.accountId,
      tokenId: reusable.tokenId,
      token: credential.token,
      expiresAt: credential.expiresAt,
      apiBaseUrl: input.apiBaseUrl,
      audience: input.audience,
    });
    const inventory = await record(
      async (tx, installationId) => {
        if (installationId !== reusable.installationId)
          throw new Error("gitlab_project_setup_repair_required");
        await dependencies.journal.resume(
          { ...identity, receipt: reusable },
          tx,
        );
      },
      reusable.recordedFullName
        ? {
            id: reusable.installationId,
            oldNamespacePath: reusable.recordedFullName,
          }
        : undefined,
    );
    if (
      credential.expiresAt.getTime() - dependencies.now().getTime() <=
      7 * 86_400_000
    ) {
      await rotateProtectedGitLabPublisher(
        {
          ...identity,
          ...reusable,
          apiBaseUrl: input.apiBaseUrl,
          audience: input.audience,
        },
        dependencies,
      );
    }
    await ensureBranch();
    await dependencies.webhook.ensure({
      projectId: selected.projectId,
      sourceBaseUrl: input.sourceBaseUrl,
      apiBaseUrl: input.apiBaseUrl,
      workspaceId: input.workspaceId,
      userId: lease.userId,
      authorizationId: lease.authorizationId,
    });
    return {
      installationId: inventory.installationId,
      result: { mode: "protected_setup_ready" as const },
    };
  }
  let attemptId: string | undefined;
  let installationCompleted = false;
  try {
    const prepared = await prepareProtectedGitLabPublisher(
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
            dependencies.gateway.assertProjectReviewVariablesAbsent(projectId),
          createAccount: (value) => dependencies.accounts.createAccount(value),
          addDeveloper: (value) => dependencies.accounts.addDeveloper(value),
          createToken: (value) => dependencies.accounts.createToken(value),
        },
        journal: dependencies.journal,
        assertCurrent: dependencies.assertCurrent,
        credentials: dependencies.credentials,
      },
    );
    attemptId = prepared.attemptId;
    for (const variable of variables)
      await dependencies.gateway.createProjectReviewVariable(variable);
    const completedAttempt = attemptId;
    const inventory = await record((tx) =>
      dependencies.journal.completeInstallation(
        { ...identity, attemptId: completedAttempt },
        tx,
      ),
    );
    installationCompleted = true;
    await ensureBranch();
    await dependencies.webhook.ensure({
      projectId: selected.projectId,
      sourceBaseUrl: input.sourceBaseUrl,
      apiBaseUrl: input.apiBaseUrl,
      workspaceId: input.workspaceId,
      userId: lease.userId,
      authorizationId: lease.authorizationId,
    });
    return {
      installationId: inventory.installationId,
      result: { mode: "protected_setup_ready" as const },
    };
  } catch (error) {
    if (attemptId && !installationCompleted)
      try {
        await dependencies.journal.requireRepair(attemptId);
      } catch {
        /* retain pending state */
      }
    throw error;
  }
}
