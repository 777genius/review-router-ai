import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { issuer } from "./config.ts";

export type SocialProfile =
  | "none"
  | "github"
  | "google"
  | "github-gitlab-google";
export interface SocialBrowserOrigins {
  readonly github?: string;
  readonly gitlab?: string;
  readonly google?: string;
}
interface ProviderFixture {
  readonly origin: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly counts: {
    authorizations: number;
    tokens: number;
    profiles: number;
    emails: number;
    jwks: number;
  };
  readonly keycloakEnvironment?: Partial<NodeJS.ProcessEnv>;
  setIdentity(identity: {
    id: number;
    login: string;
    name: string;
    email: string;
  }): void;
  close(): Promise<void>;
}
type StartFixture = (input: { callback: string }) => Promise<ProviderFixture>;

/** Exact producer-owned peers; the real built-in Keycloak brokers own OAuth. */
export async function prepareActualWebBrokers(
  producer: string,
  profile: SocialProfile,
  realm: Record<string, unknown>,
) {
  const owners: {
    alias: "github" | "gitlab" | "google";
    fixture: ProviderFixture;
  }[] = [];
  const close = async (): Promise<void> => {
    const failures: unknown[] = [];
    for (const owner of [...owners].reverse()) {
      const results = await Promise.allSettled([owner.fixture.close()]);
      for (const result of results)
        if (result.status === "rejected") failures.push(result.reason);
    }
    if (failures.length)
      throw new AggregateError(failures, "social_fixture_cleanup_failed");
  };
  const browserOrigins: { github?: string; gitlab?: string; google?: string } =
    {};
  // Broker settings overlay the launcher's complete process environment.
  const keycloakEnvironment: Partial<NodeJS.ProcessEnv> = {};
  try {
    if (profile !== "none") {
      const fixtures = (await import(
        pathToFileURL(join(producer, "tools/keycloak-social-fixture.ts")).href
      )) as {
        startGithubBrokerFixture: StartFixture;
        startGitlabBrokerFixture: StartFixture;
        startGoogleBrokerFixture: StartFixture;
        keycloakBrokerFixtureEnvironment(input: {
          gitlab?: ProviderFixture;
          google?: ProviderFixture;
        }): Partial<NodeJS.ProcessEnv>;
      };
      const flow = (await import(
        pathToFileURL(join(producer, "tools/provision-keycloak-brokers.ts"))
          .href
      )) as {
        BROKER_LOGIN_FLOW: string;
        brokerLoginFlow(): Record<string, unknown>;
        brokerProviderSettings(
          alias: "google",
        ): Readonly<Record<string, string>>;
      };
      const existingFlows = realm.authenticationFlows ?? [];
      assert.ok(Array.isArray(existingFlows));
      realm.authenticationFlows = [
        ...existingFlows.filter(
          (entry: unknown) =>
            !(
              entry !== null &&
              typeof entry === "object" &&
              "alias" in entry &&
              entry.alias === flow.BROKER_LOGIN_FLOW
            ),
        ),
        flow.brokerLoginFlow(),
      ];
      const providers = realm.identityProviders ?? [];
      assert.ok(Array.isArray(providers));
      const selected =
        profile === "github" || profile === "google"
          ? [profile]
          : ["github", "gitlab", "google"];
      for (const value of selected) {
        assert.ok(
          value === "github" || value === "gitlab" || value === "google",
        );
        const alias = value;
        const start =
          alias === "github"
            ? fixtures.startGithubBrokerFixture
            : alias === "gitlab"
              ? fixtures.startGitlabBrokerFixture
              : fixtures.startGoogleBrokerFixture;
        const fixture = await start({
          callback: issuer + "/broker/" + alias + "/endpoint",
        });
        owners.push({ alias, fixture });
        const address = new URL(fixture.origin);
        assert.equal(address.protocol, "http:");
        assert.equal(address.hostname, "127.0.0.1");
        assert.equal(address.origin, fixture.origin);
        fixture.setIdentity({
          id: alias === "github" ? 51011 : alias === "gitlab" ? 51012 : 51013,
          login: alias + "-reviewrouter-fixture",
          name: "Social Fixture",
          email: alias + "-reviewrouter-fixture@example.test",
        });
        browserOrigins[alias] = fixture.origin;
        const retained = providers.filter(
          (provider: unknown) =>
            !(
              provider !== null &&
              typeof provider === "object" &&
              "alias" in provider &&
              provider.alias === alias
            ),
        );
        providers.splice(0, providers.length, ...retained, {
          alias,
          providerId: alias,
          enabled: true,
          trustEmail: false,
          storeToken: false,
          firstBrokerLoginFlowAlias: flow.BROKER_LOGIN_FLOW,
          config: {
            clientId: fixture.clientId,
            clientSecret: fixture.clientSecret,
            ...(alias === "google"
              ? flow.brokerProviderSettings("google")
              : {
                  defaultScope:
                    alias === "github" ? "user:email" : "read_user openid",
                }),
            ...(alias === "github"
              ? {
                  githubJsonFormat: "true",
                  baseUrl: fixture.origin,
                  apiUrl: fixture.origin,
                }
              : {}),
          },
        });
      }
      const gitlab = owners.find((owner) => owner.alias === "gitlab")?.fixture;
      const google = owners.find((owner) => owner.alias === "google")?.fixture;
      if (gitlab !== undefined || google !== undefined)
        Object.assign(
          keycloakEnvironment,
          fixtures.keycloakBrokerFixtureEnvironment({
            ...(gitlab === undefined ? {} : { gitlab }),
            ...(google === undefined ? {} : { google }),
          }),
        );
      realm.identityProviders = providers;
    }
    return {
      profile,
      browserOrigins,
      keycloakEnvironment,
      inspect: () =>
        Object.fromEntries(
          owners.map(
            ({ alias, fixture }) =>
              [
                alias,
                {
                  authorizations: fixture.counts.authorizations,
                  tokens: fixture.counts.tokens,
                  profiles: fixture.counts.profiles,
                  emails: fixture.counts.emails,
                  ...(alias === "google" ? { jwks: fixture.counts.jwks } : {}),
                },
              ] as const,
          ),
        ),
      close,
    };
  } catch (error) {
    const cleanup = await Promise.allSettled([close()]);
    const failures = cleanup.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    );
    if (failures.length)
      throw new AggregateError([error, ...failures], "social_fixture_failed");
    throw error;
  }
}
