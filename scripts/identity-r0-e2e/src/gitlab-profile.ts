/**
 * Fixed disposable GitLab CE profile for product OAuth qualification. These
 * origins, budgets, image bytes and credentials belong only to the local TEST
 * process; they do not choose a production instance or deployment policy.
 */
export const gitLabTestProfile = Object.freeze({
  version: "19.6.2",
  edition: "ce",
  platform: "linux/amd64",
  image:
    "docker.io/gitlab/gitlab-ce@sha256:5629a7287ea1011cf0dac5efdf04749c96177aef350907e90c42a2db711e6448",
  manifestDigest:
    "sha256:5629a7287ea1011cf0dac5efdf04749c96177aef350907e90c42a2db711e6448",
  indexDigest:
    "sha256:926ff73d53698c1e3724e65a8be5cc980bd18104f87db6d8d461c6f7a84d7bba",
  providerInstance: "http://localhost:18185",
  productCallbackUrl: "http://127.0.0.1:18184/api/connections/gitlab/callback",
  protocolCallbackUrl: "http://127.0.0.1:18186/gitlab-native-callback",
  memoryBytes: 8 * 1024 ** 3,
  minimumHostMemoryBytes: 12 * 1024 ** 3,
  minimumFreeStorageBytes: 20 * 1024 ** 3,
  cpus: 2,
  pids: 1024,
  sharedMemoryBytes: 256 * 1024 ** 2,
  startupMilliseconds: 900_000,
  requestMilliseconds: 5_000,
  responseBytes: 262_144,
});

export const gitLabProductCases = [
  "gitlab-product-decline-preserves-central-session",
  "gitlab-product-inventory-consent-resumes-discovery",
  "gitlab-product-setup-consent-provisions-owned-project",
  "gitlab-product-disconnect-preserves-central-session",
] as const;

export const gitLabProtocolCases = [
  "gitlab-native-invalid-PKCE-refused",
  "gitlab-native-authorization-code-single-use",
  "gitlab-native-refresh-invalidates-old-pair",
  "gitlab-native-read-api-refuses-setup-write",
] as const;

export const gitLabScreenshots = [
  "gitlab-native-consent.png",
  "gitlab-inventory-connected.png",
  "gitlab-setup-resumed.png",
  "gitlab-installation-complete.png",
  "gitlab-declined-still-signed-in.png",
] as const;

export interface GitLabFixtureSeed {
  readonly configuration: {
    readonly providerInstance: string;
    readonly clientId: string;
    readonly callbackUrl: string;
  };
  readonly clientSecret: string;
  readonly nativeUser: {
    readonly id: string;
    readonly login: string;
    readonly password: string;
  };
  readonly group: { readonly id: string; readonly path: string };
  readonly sourceProject: {
    readonly id: string;
    readonly path: string;
    readonly defaultBranch: "main";
  };
  readonly controlProject: {
    readonly id: string;
    readonly path: string;
    readonly ref: "main";
  };
  readonly reviewToken: string;
}

/** Closed nonsecret result; never spread a seed or provider response into it. */
export interface GitLabFixturePublicReceipt {
  readonly schemaVersion: 1;
  readonly kind: "owned-gitlab-ce-product-oauth";
  readonly version: string;
  readonly image: string;
  readonly platform: string;
  readonly providerInstance: string;
  readonly nativeProvider: true;
  readonly productionActivation: false;
  readonly bootstrapCredentialRevoked: boolean;
  readonly loopbackOnly: boolean;
  readonly internalNetwork: boolean;
  readonly containerRemoved: boolean;
  readonly volumesRemoved: number;
  readonly networkRemoved: boolean;
}
