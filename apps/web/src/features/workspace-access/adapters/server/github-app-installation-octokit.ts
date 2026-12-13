import { App } from "@octokit/app";
import { Octokit } from "@octokit/rest";
import { requireGitHubAppPrivateKey } from "@reviewrouter/platform-config";
import { githubAppTestTransport } from "./github-app-test-transport";

const repositoryReadPermissions = {
  actions: "read",
  checks: "read",
  pull_requests: "read",
  statuses: "read",
} as const;

type InstallationAuthentication = Readonly<{
  token?: unknown;
  repositoryIds?: readonly unknown[];
  permissions?: Readonly<Record<string, unknown>>;
}>;

export async function createGitHubAppInstallationOctokit(
  githubInstallationId: string,
  repositoryRead?: {
    readonly repositoryId: string;
    readonly signal: AbortSignal;
  },
) {
  repositoryRead?.signal.throwIfAborted();
  const appId = process.env.GITHUB_APP_ID;
  if (!appId) throw new Error("missing_env:GITHUB_APP_ID");
  const testTransport = githubAppTestTransport();
  const ProviderOctokit = testTransport.Octokit ?? Octokit;
  const app = new App({
    appId,
    privateKey: requireGitHubAppPrivateKey(),
    ...(repositoryRead
      ? {
          Octokit: ProviderOctokit.defaults({
            // The SDK deduplicates token POSTs across readers. Only an
            // independent transport deadline may cancel the shared exchange.
            request: { signal: AbortSignal.timeout(20_000), redirect: "error" },
          }),
        }
      : testTransport),
  });

  if (!repositoryRead)
    return app.getInstallationOctokit(Number(githubInstallationId));
  const installationId = parsePositiveSafeGitHubId(
    githubInstallationId,
    "github_installation_id_invalid",
  );
  const repositoryId = parsePositiveSafeGitHubId(
    repositoryRead.repositoryId,
    "github_repository_id_invalid",
  );
  // Scope the official auth call, not the installation hook: that hook requests
  // an installation-wide token. Each reader gets a fresh auth state and checks
  // the actual provider response before retaining its single scoped client.
  const authentication = (await app.octokit.auth({
    type: "installation",
    installationId,
    repositoryIds: [repositoryId],
    permissions: repositoryReadPermissions,
  })) as InstallationAuthentication;
  repositoryRead.signal.throwIfAborted();
  if (typeof authentication.token !== "string" || !authentication.token) {
    throw new Error("installation_token_invalid_response");
  }
  if (
    authentication.repositoryIds?.length !== 1 ||
    authentication.repositoryIds[0] !== repositoryId
  ) {
    throw new Error("installation_token_repository_scope_mismatch");
  }
  const permissions = authentication.permissions;
  if (
    !permissions ||
    Object.keys(repositoryReadPermissions).some(
      (name) => permissions[name] !== "read",
    ) ||
    Object.entries(permissions).some(
      ([name, access]) =>
        access !== "read" ||
        (!Object.hasOwn(repositoryReadPermissions, name) &&
          name !== "metadata"),
    )
  ) {
    throw new Error("installation_token_permissions_mismatch");
  }
  // Keep the token private and avoid re-entering the broad installation hook.
  // Current-operation signals belong on GETs, not on this retained client.
  return new ProviderOctokit({ auth: authentication.token });
}

export function parsePositiveSafeGitHubId(
  value: string,
  error: string,
): number {
  if (!/^[1-9][0-9]*$/u.test(value)) throw new Error(error);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new Error(error);
  return parsed;
}
