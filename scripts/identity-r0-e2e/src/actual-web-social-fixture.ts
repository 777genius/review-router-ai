import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { issuer } from "./config.ts";

export type SocialProfile = "none" | "github" | "github-and-gitlab";
export interface SocialBrowserOrigins {
  readonly github?: string;
  readonly gitlab?: string;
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
  };
  readonly keycloakEnvironment?: NodeJS.ProcessEnv;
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
  const owners: { alias: "github" | "gitlab"; fixture: ProviderFixture }[] = [];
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
  const browserOrigins: { github?: string; gitlab?: string } = {};
  const keycloakEnvironment: NodeJS.ProcessEnv = {};
  try {
    if (profile !== "none") {
      const fixtures = (await import(
        pathToFileURL(join(producer, "tools/keycloak-social-fixture.ts")).href
      )) as {
        startGithubBrokerFixture: StartFixture;
        startGitlabBrokerFixture: StartFixture;
      };
      const flow = (await import(
        pathToFileURL(join(producer, "tools/provision-keycloak-brokers.ts"))
          .href
      )) as {
        BROKER_LOGIN_FLOW: string;
        brokerLoginFlow(): Record<string, unknown>;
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
      const selected = profile === "github" ? ["github"] : ["github", "gitlab"];
      for (const value of selected) {
        assert.ok(value === "github" || value === "gitlab");
        const alias = value;
        const start =
          alias === "github"
            ? fixtures.startGithubBrokerFixture
            : fixtures.startGitlabBrokerFixture;
        const fixture = await start({
          callback: issuer + "/broker/" + alias + "/endpoint",
        });
        owners.push({ alias, fixture });
        const address = new URL(fixture.origin);
        assert.equal(address.protocol, "http:");
        assert.equal(address.hostname, "127.0.0.1");
        assert.equal(address.origin, fixture.origin);
        fixture.setIdentity({
          id: alias === "github" ? 51011 : 51012,
          login: alias + "-reviewrouter-fixture",
          name: "Social Fixture",
          email: alias + "-reviewrouter-fixture@example.test",
        });
        browserOrigins[alias] = fixture.origin;
        Object.assign(keycloakEnvironment, fixture.keycloakEnvironment);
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
            defaultScope:
              alias === "github" ? "user:email" : "read_user openid",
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
      realm.identityProviders = providers;
    }
    return {
      profile,
      browserOrigins,
      keycloakEnvironment,
      inspect: () =>
        Object.fromEntries(
          owners.map(({ alias, fixture }) => [alias, { ...fixture.counts }]),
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
