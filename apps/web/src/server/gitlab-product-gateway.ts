import type { Prisma } from "@prisma/client";
import { GitLabConnectionFailure } from "@reviewrouter/features-auth/gitlab-connection";

export interface GitLabOAuthInstallationAccess {
  readonly providerInstance: string;
  readonly beforeRequest: () => Promise<void>;
  readonly rejected: () => Promise<void>;
  readonly beforeCommit: (tx: Prisma.TransactionClient) => Promise<void>;
}

/** Preserve the existing gateway, with a closed origin and fresh authority at dispatch. */
export function gitLabOAuthFetch(
  access: GitLabOAuthInstallationAccess,
): typeof fetch {
  const prefix = access.providerInstance + "/api/v4/";
  return async (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (
      !url.startsWith(prefix) ||
      new URL(url).origin !== new URL(access.providerInstance).origin
    )
      throw new GitLabConnectionFailure("instance-conflict");
    await access.beforeRequest();
    const timeout = AbortSignal.timeout(5_000);
    const signal = init?.signal
      ? AbortSignal.any([init.signal, timeout])
      : timeout;
    const response = await fetch(input, { ...init, redirect: "error", signal });
    try {
      if (response.status === 401) {
        await access.rejected();
        throw new GitLabConnectionFailure("reconnect-required");
      }
      await access.beforeRequest();
      return response;
    } catch (error) {
      await response.body?.cancel().catch(() => undefined);
      throw error;
    }
  };
}
