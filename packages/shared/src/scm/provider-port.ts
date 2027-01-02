import type { ScmProvider } from "./index";

export type ScmCapability =
  | "managedReview"
  | "mergeRequestNotes"
  | "ci"
  | "webhooks"
  | "oauthApp"
  | "selfManagedInstance"
  | "namespaceWorkspaces"
  | "enterpriseInstallation"
  | "automaticAppRegistration"
  | "workflowProvisioning"
  | "gatewayOnlyReview"
  | "installationScopedReview"
  | "reviewRiskBanner"
  | "managedReviewSetup"
  | "githubInstallationSecrets"
  | "repositoryStars"
  | "reviewPauseControl"
  | "setupPullRequestRefresh"
  | "gatewayReviewDispatch"
  | "gatewayPublicationPayloads"
  | "relatedTargetCheckoutSource"
  | "relatedTargetRuntimeSource"
  | "authoritySourceAccess";

export type ScmRepositoryRef = {
  readonly fullName: string;
  readonly sourceBaseUrl?: string | null;
};

export interface ScmRepositoryPort {
  readonly repositoryUrl: (repository: ScmRepositoryRef) => string | null;
}

export interface ScmInstallationPort {
  readonly label: string;
}

export interface ScmReviewPort {
  readonly supportsManagedReview: boolean;
}

export interface ScmPublishingPort {
  readonly noteNoun: "comment" | "note";
}

export type ScmBlobUrlInput = {
  readonly repositoryFullName: string;
  readonly sourceBaseUrl?: string | null;
  readonly sha: string;
  readonly filePath: string;
  readonly line?: number;
};

export interface ScmLinksPort {
  readonly repositoryUrl: (repository: ScmRepositoryRef) => string | null;
  readonly blobUrl: (input: ScmBlobUrlInput) => string | null;
}

export interface ScmProviderPort {
  readonly provider: ScmProvider;
  readonly label: string;
  readonly capabilities: Readonly<Record<ScmCapability, boolean>>;
  readonly repository: ScmRepositoryPort;
  readonly installation: ScmInstallationPort;
  readonly review: ScmReviewPort;
  readonly publishing: ScmPublishingPort;
  readonly links: ScmLinksPort;
}

export const scmProviderCapabilities: Readonly<
  Record<ScmProvider, Readonly<Record<ScmCapability, boolean>>>
> = Object.freeze({
  github: Object.freeze({
    managedReview: true,
    mergeRequestNotes: true,
    ci: true,
    webhooks: true,
    oauthApp: true,
    selfManagedInstance: false,
    namespaceWorkspaces: false,
    enterpriseInstallation: true,
    automaticAppRegistration: false,
    workflowProvisioning: true,
    gatewayOnlyReview: false,
    installationScopedReview: true,
    reviewRiskBanner: true,
    managedReviewSetup: false,
    githubInstallationSecrets: true,
    repositoryStars: true,
    reviewPauseControl: true,
    setupPullRequestRefresh: true,
    gatewayReviewDispatch: false,
    gatewayPublicationPayloads: false,
    relatedTargetCheckoutSource: true,
    relatedTargetRuntimeSource: false,
    authoritySourceAccess: true,
  }),
  gitlab: Object.freeze({
    managedReview: true,
    mergeRequestNotes: true,
    ci: true,
    webhooks: true,
    oauthApp: true,
    selfManagedInstance: true,
    namespaceWorkspaces: true,
    enterpriseInstallation: false,
    automaticAppRegistration: true,
    workflowProvisioning: false,
    gatewayOnlyReview: true,
    installationScopedReview: false,
    reviewRiskBanner: false,
    managedReviewSetup: true,
    githubInstallationSecrets: false,
    repositoryStars: false,
    reviewPauseControl: false,
    setupPullRequestRefresh: false,
    gatewayReviewDispatch: true,
    gatewayPublicationPayloads: true,
    relatedTargetCheckoutSource: false,
    relatedTargetRuntimeSource: true,
    authoritySourceAccess: false,
  }),
});

export const scmCapabilities = Object.freeze(
  Object.keys(scmProviderCapabilities.github) as ScmCapability[],
);

export function isScmCapability(value: string): value is ScmCapability {
  return (scmCapabilities as readonly string[]).includes(value);
}

/** Structural contract check for provider descriptors (adapters and tests). */
export function isScmProviderPort(value: unknown): value is ScmProviderPort {
  if (value === null || typeof value !== "object") return false;
  const port = value as Partial<ScmProviderPort>;
  return (
    typeof port.provider === "string" &&
    port.provider.length > 0 &&
    typeof port.label === "string" &&
    port.label.length > 0 &&
    port.capabilities !== null &&
    typeof port.capabilities === "object" &&
    scmCapabilities.every(
      (capability) => typeof port.capabilities?.[capability] === "boolean",
    ) &&
    typeof port.repository?.repositoryUrl === "function" &&
    typeof port.links?.repositoryUrl === "function" &&
    typeof port.links?.blobUrl === "function" &&
    typeof port.installation?.label === "string" &&
    typeof port.review?.supportsManagedReview === "boolean" &&
    (port.publishing?.noteNoun === "comment" ||
      port.publishing?.noteNoun === "note")
  );
}
