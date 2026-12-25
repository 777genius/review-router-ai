import { decryptServerToken } from "@reviewrouter/features-auth";
import {
  OpenIdGitLabConnectionOAuth,
  type GitLabConnectionConfiguration,
  type GitLabConnectionOAuthPort,
} from "@reviewrouter/features-auth/gitlab-connection";
import {
  createUserGitLabAgent,
  createUserGitLabFetch,
  gitLabInstanceAppSecretBinding,
  gitLabInstanceCallbackPath,
  readGitLabInstanceDeniedCidrs,
} from "@reviewrouter/features-gitlab-integration";
import type { PrismaClient } from "@reviewrouter/platform-db";
import {
  gitLabDotComBaseUrl,
  gitLabInstance,
  type GitLabInstance,
} from "@reviewrouter/shared/scm";

/** Everything needed to use one grant: the OAuth app it came from and the only
 * host its tokens may be sent to. */
export type GitLabWorkerConnection = {
  readonly instance: GitLabInstance;
  readonly configuration: GitLabConnectionConfiguration;
  readonly oauth: Pick<GitLabConnectionOAuthPort, "refresh">;
};

export interface GitLabWorkerInstances {
  /** GitLab.com and, when enabled, the connected self-managed instances. */
  baseUrls(): Promise<string[]>;
  instance(baseUrl: string): GitLabInstance;
  connection(input: {
    readonly authorizationId: string;
    readonly sourceBaseUrl: string;
  }): Promise<GitLabWorkerConnection>;
}

const unreachableAfterFailures = 3;
const unreachableBackoffMs = 120_000;

/** After 3 network errors in a row an instance is skipped for a while, so one
 * dead server cannot fill every batch with timeouts. */
export class GitLabInstanceCircuit {
  private readonly states = new Map<
    string,
    { failures: number; openUntil: number }
  >();
  constructor(private readonly now: () => number = Date.now) {}

  wrap(baseUrl: string, fetchImpl: typeof fetch): typeof fetch {
    return async (input, init) => {
      if ((this.states.get(baseUrl)?.openUntil ?? 0) > this.now())
        throw new Error("gitlab_instance_unreachable");
      try {
        const response = await fetchImpl(input, init);
        this.states.delete(baseUrl);
        return response;
      } catch (error) {
        const failures = (this.states.get(baseUrl)?.failures ?? 0) + 1;
        this.states.set(baseUrl, {
          failures,
          openUntil:
            failures >= unreachableAfterFailures
              ? this.now() + unreachableBackoffMs
              : 0,
        });
        throw error;
      }
    };
  }
}

export class PrismaGitLabWorkerInstances implements GitLabWorkerInstances {
  private readonly deniedCidrs: readonly string[] | null;
  private readonly circuit = new GitLabInstanceCircuit();

  constructor(
    private readonly prisma: Pick<PrismaClient, "$queryRaw">,
    private readonly env: Readonly<Record<string, string | undefined>>,
    private readonly dotCom: GitLabWorkerConnection,
    /** Origin of the web app, which owns the registered redirect URIs. */
    private readonly webUrl: string,
  ) {
    // Same switch as the web and the API.
    this.deniedCidrs = readGitLabInstanceDeniedCidrs(env);
  }

  async baseUrls(): Promise<string[]> {
    if (!this.deniedCidrs) return [gitLabDotComBaseUrl];
    const rows = await this.prisma.$queryRaw<Array<{ baseUrl: string }>>`
      SELECT url AS "baseUrl" FROM public.rr_gitlab_worker_instance_urls() AS url
    `;
    return [gitLabDotComBaseUrl, ...rows.map((row) => row.baseUrl)];
  }

  instance(baseUrl: string): GitLabInstance {
    if (baseUrl === gitLabDotComBaseUrl) return this.dotCom.instance;
    if (!this.deniedCidrs) throw new Error("gitlab_instances_disabled");
    return gitLabInstance(
      baseUrl,
      this.circuit.wrap(
        baseUrl,
        createUserGitLabFetch({ deniedCidrs: this.deniedCidrs }),
      ),
    );
  }

  async connection(input: {
    readonly authorizationId: string;
    readonly sourceBaseUrl: string;
  }): Promise<GitLabWorkerConnection> {
    if (input.sourceBaseUrl === gitLabDotComBaseUrl) return this.dotCom;
    const instance = this.instance(input.sourceBaseUrl);
    const rows = await this.prisma.$queryRaw<
      Array<{
        instanceId: string;
        baseUrl: string;
        appId: string;
        ownerUserId: string;
        clientId: string;
        encryptedClientSecret: string;
      }>
    >`
      SELECT * FROM public.rr_gitlab_worker_instance_app(${input.authorizationId})
    `;
    const app = rows[0];
    if (rows.length !== 1 || !app || app.baseUrl !== input.sourceBaseUrl)
      throw new Error("gitlab_instance_app_unavailable");
    const configuration: GitLabConnectionConfiguration = {
      sourceBaseUrl: app.baseUrl,
      clientId: app.clientId,
      callbackUrl: new URL(
        gitLabInstanceCallbackPath(app.baseUrl),
        this.webUrl,
      ).toString(),
      instanceAppId: app.appId,
    };
    const deniedCidrs = this.deniedCidrs!;
    return {
      instance,
      configuration,
      oauth: new OpenIdGitLabConnectionOAuth(
        configuration,
        decryptServerToken(
          app.encryptedClientSecret,
          this.env,
          gitLabInstanceAppSecretBinding(app),
        ),
        { agent: () => createUserGitLabAgent({ deniedCidrs }) },
      ),
    };
  }
}
