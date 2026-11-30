/**
 * Public fixture owner for one local GitLab TEST instance. Private seed material
 * is explicit to the caller; the final receipt is constructed field by field
 * after native cleanup and contains no credentials or provider response bodies.
 */
import assert from "node:assert/strict";
import { bootstrapOwnedGitLab } from "./gitlab-bootstrap.ts";
import { startOwnedGitLab } from "./gitlab-process.ts";
import { gitLabRequest, record } from "./gitlab-http.ts";
import {
  gitLabTestProfile,
  type GitLabFixtureSeed,
  type GitLabFixturePublicReceipt,
} from "./gitlab-profile.ts";

export interface GitLabOAuthFixture {
  readonly seed: GitLabFixtureSeed;
  readonly environment: Readonly<Record<string, string>>;
  assertRunning(): Promise<void>;
  assertInstalled(): Promise<void>;
  close(): Promise<void>;
  publicReceipt(): GitLabFixturePublicReceipt;
}

/** Prepare the fixed TEST profile before the genuine central browser login. */
export async function prepareGitLabOAuthFixture(input: {
  readonly root: string;
  readonly privateDirectory: string;
  readonly signal: AbortSignal;
}): Promise<GitLabOAuthFixture> {
  const container = await startOwnedGitLab(input);
  let seed: GitLabFixtureSeed;
  try {
    seed = await bootstrapOwnedGitLab(container, input.signal);
  } catch (error) {
    const primary = new Error("gitlab_fixture_bootstrap_failed", {
      cause: error,
    });
    try {
      await container.close();
    } catch (cleanup) {
      throw new AggregateError(
        [primary, cleanup],
        "gitlab_fixture_bootstrap_and_cleanup_failed",
        { cause: cleanup },
      );
    }
    throw primary;
  }
  const environment = Object.freeze({
    GITLAB_PRODUCT_OAUTH_BASE_URL: seed.configuration.providerInstance,
    GITLAB_PRODUCT_OAUTH_CLIENT_ID: seed.configuration.clientId,
    GITLAB_PRODUCT_OAUTH_CLIENT_SECRET: seed.clientSecret,
    REVIEW_ROUTER_GITLAB_API_BASE_URL:
      seed.configuration.providerInstance + "/api/v4",
    REVIEW_ROUTER_GITLAB_CONTROL_PROJECT_PATH: seed.controlProject.path,
    REVIEW_ROUTER_GITLAB_CONTROL_PROJECT_CONFIG_PATH: ".gitlab-ci.yml",
    REVIEW_ROUTER_GITLAB_CONTROL_PROJECT_REF: seed.controlProject.ref,
    REVIEW_ROUTER_GITLAB_OIDC_AUDIENCE: "reviewrouter",
  });
  return {
    seed,
    environment,
    assertRunning: () => container.assertRunning(),
    async assertInstalled() {
      await container.assertRunning();
      const token = { kind: "private-token" as const, value: seed.reviewToken };
      const project = await gitLabRequest({
        path: "/api/v4/projects/" + seed.sourceProject.id,
        token,
        signal: input.signal,
      });
      assert.equal(project.status, 200);
      assert.equal(
        record(project.value).path_with_namespace,
        seed.sourceProject.path,
      );
      assert.equal(
        record(project.value).ci_config_path,
        ".gitlab-ci.yml@" +
          seed.controlProject.path +
          ":" +
          seed.controlProject.ref,
      );
      const variables = await gitLabRequest({
        path: "/api/v4/groups/" + seed.group.id + "/variables?per_page=100",
        token,
        signal: input.signal,
      });
      assert.equal(variables.status, 200);
      assert.ok(Array.isArray(variables.value));
      const rows = variables.value.map(record);
      const credential = rows.filter(
        (value) => value.key === "REVIEWROUTER_GITLAB_TOKEN",
      );
      assert.equal(credential.length, 1);
      assert.equal(credential[0]?.value, seed.reviewToken);
      assert.equal(credential[0]?.masked, true);
      assert.equal(credential[0]?.protected, false);
      const api = rows.filter((value) => value.key === "REVIEWROUTER_API_URL");
      assert.equal(api.length, 1);
      assert.equal(api[0]?.value, "http://127.0.0.1:4000");
      const audience = rows.filter(
        (value) => value.key === "REVIEWROUTER_ID_TOKEN_AUDIENCE",
      );
      assert.equal(audience.length, 1);
      assert.equal(audience[0]?.value, "reviewrouter");
      // The control configuration and runner census are owned; this proves API
      // provisioning, not execution of an AI review or a production pipeline.
      const control = await gitLabRequest({
        path: "/api/v4/projects/" + seed.controlProject.id + "/runners",
        token,
        signal: input.signal,
      });
      assert.equal(control.status, 200);
      assert.deepEqual(control.value, []);
    },
    close: () => container.close(),
    publicReceipt() {
      return {
        schemaVersion: 1,
        kind: "owned-gitlab-ce-product-oauth",
        version: gitLabTestProfile.version,
        image: gitLabTestProfile.image,
        platform: gitLabTestProfile.platform,
        providerInstance: gitLabTestProfile.providerInstance,
        nativeProvider: true,
        productionActivation: false,
        bootstrapCredentialRevoked: true,
        ...container.observation(),
      };
    },
  };
}
