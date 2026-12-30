import type { GitLabCiVariableSpec } from "../../domain/gitlab-installation";
import type { GitLabPreparedSetup } from "./gitlab-installation-port";
import type { GitLabPublisherProvider } from "../use-cases/prepare-gitlab-project-publisher";
import type { GitLabGroupProject } from "../../domain/gitlab-installation";
import type { GitLabBulkProvisionResult } from "../use-cases/provision-gitlab-reviewrouter-projects";
import type { prepareProtectedGitLabPublisher } from "../use-cases/prepare-protected-gitlab-publisher";
import type { rotateProtectedGitLabPublisher } from "../use-cases/rotate-protected-gitlab-publisher";

/** Our record of a managed review branch. */
export type GitLabManagedBranchReceipt = Readonly<{
  name: string;
  baseSha: string;
  commitSha: string | null;
  runtimeImage: string;
  baseHasRootCi: boolean;
  runnerTag: string | null;
  state:
    | "create_pending"
    | "protect_pending"
    | "ready"
    | "update_pending"
    | "repair_required";
}>;

export type GitLabPublisherResumeIdentity = Readonly<{
  projectId: string;
  fullName: string;
  workspaceId: string;
  userId: string;
  authorizationId: string;
  authorizationRevision: number;
}>;

export type GitLabReusablePublisher = Readonly<{
  attemptId: string;
  accountId: string;
  tokenId: string;
  installationId: string;
  phase: "completed" | "suspended";
  /** Present only when this same project was renamed on GitLab. */
  recordedFullName?: string | undefined;
}>;
export type GitLabPublisherRotationIdentity = GitLabPublisherResumeIdentity &
  Readonly<{
    attemptId: string;
    accountId: string;
    tokenId: string;
    installationId: string;
  }>;

export type GitLabProtectedInstallationLease = Readonly<{
  userId: string;
  authorizationId: string;
  revision: number;
  externalUserId: string;
  scope: string;
}>;
type PermissionReceipt = Readonly<{ id: string; version: string }>;
export interface GitLabProtectedInstallationJournal {
  capturePermissionReceipt(
    input: Omit<GitLabPublisherResumeIdentity, "fullName">,
  ): Promise<PermissionReceipt | null>;
  suspendForPermissionLoss(
    input: Omit<GitLabPublisherResumeIdentity, "fullName"> & {
      readonly receipt: PermissionReceipt | null;
    },
  ): Promise<void>;
  findReusable(
    input: GitLabPublisherResumeIdentity,
  ): Promise<GitLabReusablePublisher | null>;
  readManagedBranch(
    input: GitLabPublisherRotationIdentity,
  ): Promise<GitLabManagedBranchReceipt | null>;
  claimManagedBranch(
    input: GitLabPublisherRotationIdentity & {
      readonly baseSha: string;
      readonly runtimeImage: string;
      readonly baseHasRootCi: boolean;
      readonly runnerTag?: string | undefined;
    },
  ): Promise<GitLabManagedBranchReceipt>;
  advanceManagedBranch(
    input: GitLabPublisherRotationIdentity & {
      readonly branch: string;
      readonly commitSha: string;
      readonly from: "create_pending" | "protect_pending";
    },
  ): Promise<void>;
}
export type GitLabProtectedInstallationCredentials = Parameters<
  typeof prepareProtectedGitLabPublisher
>[1]["credentials"] &
  Parameters<typeof rotateProtectedGitLabPublisher>[1]["credentials"] & {
    assertConfigured(): void;
    readForSetup(
      input: Omit<
        GitLabPublisherRotationIdentity,
        "fullName" | "attemptId" | "installationId"
      > & { readonly provisioningId: string },
    ): Promise<{ readonly token: string; readonly expiresAt: Date }>;
  };
/** The adapter commits inventory and publisher completion atomically, checking
 * workspace activity inside that transaction. No transaction handle escapes. */
export interface GitLabProtectedInstallationInventory {
  requestStartedAt(): Promise<Date>;
  assertProjectsNotOwned(input: {
    readonly workspaceId: string;
    readonly sourceBaseUrl: string;
    readonly namespacePath: string;
    readonly projects: readonly Pick<
      GitLabGroupProject,
      "projectId" | "fullName"
    >[];
    readonly expectedInstallationId?: string | undefined;
  }): Promise<void>;
  recordProtected(input: {
    readonly workspaceId: string;
    readonly installedByUserId: string;
    readonly sourceBaseUrl: string;
    readonly namespacePath: string;
    readonly sourceKind: "project";
    readonly requestStartedAt: Date;
    readonly selectedProjects: readonly GitLabGroupProject[];
    readonly provision: GitLabBulkProvisionResult;
    readonly renameInstallation?:
      | { readonly id: string; readonly oldNamespacePath: string }
      | undefined;
    readonly completion:
      | {
          readonly kind: "new";
          readonly identity: GitLabPublisherResumeIdentity;
          readonly attemptId: string;
        }
      | {
          readonly kind: "resume";
          readonly identity: GitLabPublisherResumeIdentity;
          readonly receipt: GitLabReusablePublisher;
        };
  }): Promise<{ readonly installationId: string }>;
}

export interface GitLabProtectedInstallationGateway {
  assertNoUnclaimedManagedBranch(projectId: string): Promise<void>;
  resolveSelectedAccountProject(input: {
    readonly projectId: string;
    readonly externalUserId: string;
  }): Promise<GitLabGroupProject>;
  inspectManagedReviewBranchBase(input: {
    readonly projectId: string;
    readonly fullName: string;
    readonly runtimeImage: string;
    readonly runnerTag?: string | undefined;
  }): Promise<{ readonly baseSha: string; readonly baseHasRootCi: boolean }>;
  prepareProtectedReviewSetup(input: {
    readonly projectId: string;
    readonly fullName: string;
    readonly runtimeImage: string;
    readonly trustedRuntimeImages?: readonly string[] | undefined;
    readonly managedBranch?:
      | {
          readonly name: string;
          readonly commitSha: string;
          readonly runnerTag?: string | undefined;
        }
      | undefined;
  }): Promise<{
    readonly protectedBranch: string;
    readonly configSha: string;
    readonly configRefUri: string;
    readonly changed: boolean;
    readonly prepared: GitLabPreparedSetup;
  }>;
  assertProjectReviewVariablesAbsent(projectId: string): Promise<void>;
  createProjectReviewVariable(variable: GitLabCiVariableSpec): Promise<void>;
  assertProtectedProjectPublisher: Parameters<
    typeof rotateProtectedGitLabPublisher
  >[1]["gateway"]["assertProtectedProjectPublisher"];
}
type ManagedBranchCreate = Readonly<{
  projectId: string;
  branch: string;
  baseSha: string;
  baseHasRootCi: boolean;
  runtimeImage: string;
  runnerTag?: string | undefined;
}>;
export interface GitLabManagedReviewBranchPort {
  create(input: ManagedBranchCreate): Promise<{ readonly commitSha: string }>;
  reconcileCreate(
    input: ManagedBranchCreate,
  ): Promise<{ readonly commitSha: string }>;
  protect(input: {
    readonly projectId: string;
    readonly branch: string;
  }): Promise<void>;
}
export type GitLabProtectedInstallationAccounts = Pick<
  GitLabPublisherProvider,
  "createAccount" | "addDeveloper" | "createToken"
> &
  Parameters<typeof rotateProtectedGitLabPublisher>[1]["accounts"];
