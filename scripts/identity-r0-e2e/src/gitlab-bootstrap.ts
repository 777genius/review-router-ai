/**
 * Bootstrap only the empty owned GitLab container through its native Rails and
 * public APIs. The one administrator credential is revoked before any browser
 * proof; later operations use the disposable nonadministrator's own grants.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { gitLabRequest, positiveId, record, secret } from "./gitlab-http.ts";
import { gitLabTestProfile, type GitLabFixtureSeed } from "./gitlab-profile.ts";
import type { GitLabContainerOwner } from "./gitlab-process.ts";

const controlConfig = [
  "stages: [review]",
  "reviewrouter_owned_probe:",
  "  stage: review",
  "  script:",
  "    - 'printf \"owned GitLab installation fixture\\n\"'",
  "  rules:",
  "    - if: '$CI_PIPELINE_SOURCE == \"merge_request_event\"'",
  "",
].join("\n");

/** Create one native user, one OAuth app, and exactly two private projects. */
export async function bootstrapOwnedGitLab(
  container: GitLabContainerOwner,
  signal: AbortSignal,
): Promise<GitLabFixtureSeed> {
  let bootstrap: string | undefined = await container.bootstrapCredential();
  const password = randomBytes(32).toString("base64url") + "aA1!";
  const login = "rr-gitlab-user";
  const groupPath = "rr-owned-oauth";
  const api = async (
    path: string,
    method: "GET" | "POST" | "PUT",
    expected: number,
    body?: Readonly<Record<string, unknown>>,
  ): Promise<unknown> => {
    assert.ok(bootstrap !== undefined);
    await container.assertRunning();
    const result = await gitLabRequest({
      path,
      method,
      signal,
      token: { kind: "private-token", value: bootstrap },
      ...(body === undefined ? {} : { body }),
    });
    assert.equal(
      result.status,
      expected,
      "gitlab_fixture_bootstrap_api_status",
    );
    return result.value;
  };
  let outcome:
    | { readonly ok: true; readonly value: GitLabFixtureSeed }
    | { readonly ok: false; readonly error: unknown };
  try {
    const settings = record(
      await api("/api/v4/application/settings", "PUT", 200, {
        signup_enabled: false,
        gravatar_enabled: false,
        usage_ping_enabled: false,
        version_check_enabled: false,
      }),
    );
    assert.equal(settings.signup_enabled, false);
    assert.equal(settings.gravatar_enabled, false);
    assert.equal(settings.usage_ping_enabled, false);
    assert.equal(settings.version_check_enabled, false);
    const user = record(
      await api("/api/v4/users", "POST", 201, {
        email: "rr-gitlab-user@fixture.invalid",
        name: "ReviewRouter GitLab fixture",
        username: login,
        password,
        admin: false,
        skip_confirmation: true,
        reset_password: false,
        force_random_password: false,
      }),
    );
    const userId = positiveId(user.id);
    assert.equal(user.username, login);
    assert.equal(user.is_admin, false);
    assert.equal(user.state, "active");
    const application = record(
      await api("/api/v4/applications", "POST", 201, {
        name: "ReviewRouter owned OAuth TEST",
        redirect_uri:
          gitLabTestProfile.productCallbackUrl +
          "\n" +
          gitLabTestProfile.protocolCallbackUrl,
        scopes: "read_api api",
        confidential: true,
      }),
    );
    assert.equal(application.application_name, "ReviewRouter owned OAuth TEST");
    assert.equal(application.confidential, true);
    assert.ok(Array.isArray(application.scopes));
    assert.deepEqual([...application.scopes].sort(), ["api", "read_api"]);
    assert.ok(typeof application.callback_url === "string");
    assert.deepEqual(
      application.callback_url.split(/\s+/u).sort(),
      [
        gitLabTestProfile.productCallbackUrl,
        gitLabTestProfile.protocolCallbackUrl,
      ].sort(),
    );
    const clientId = secret(application.application_id);
    const clientSecret = secret(application.secret);
    const group = record(
      await api("/api/v4/groups", "POST", 201, {
        name: "ReviewRouter owned OAuth TEST",
        path: groupPath,
        visibility: "private",
        request_access_enabled: false,
      }),
    );
    const groupId = positiveId(group.id);
    assert.equal(group.full_path, groupPath);
    assert.equal(group.visibility, "private");
    const member = record(
      await api("/api/v4/groups/" + groupId + "/members", "POST", 201, {
        user_id: Number(userId),
        access_level: 50,
      }),
    );
    assert.equal(positiveId(member.id), userId);
    assert.equal(member.access_level, 50);
    const createProject = async (
      path: string,
    ): Promise<{ id: string; path: string }> => {
      const value = record(
        await api("/api/v4/projects", "POST", 201, {
          name: path,
          path,
          namespace_id: Number(groupId),
          visibility: "private",
          initialize_with_readme: true,
          default_branch: "main",
          shared_runners_enabled: false,
          group_runners_enabled: false,
          auto_devops_enabled: false,
          emails_enabled: false,
        }),
      );
      assert.equal(value.path_with_namespace, groupPath + "/" + path);
      assert.equal(value.default_branch, "main");
      assert.equal(value.visibility, "private");
      assert.equal(value.shared_runners_enabled, false);
      return { id: positiveId(value.id), path: groupPath + "/" + path };
    };
    const source = await createProject("source");
    const control = await createProject("control");
    const commit = record(
      await api(
        "/api/v4/projects/" + control.id + "/repository/commits",
        "POST",
        201,
        {
          branch: "main",
          commit_message: "Add an owned fixture configuration",
          actions: [
            {
              action: "create",
              file_path: ".gitlab-ci.yml",
              content: controlConfig,
            },
          ],
        },
      ),
    );
    assert.ok(
      typeof commit.id === "string" && /^[a-f0-9]{40}$/u.test(commit.id),
    );
    const runners = await api("/api/v4/runners/all?per_page=100", "GET", 200);
    assert.deepEqual(
      runners,
      [],
      "gitlab_fixture_no_runner_or_external_pipeline_execution",
    );
    const review = record(
      await api(
        "/api/v4/users/" + userId + "/personal_access_tokens",
        "POST",
        201,
        {
          name: "ReviewRouter owned review credential",
          scopes: ["api"],
          expires_at: new Date(Date.now() + 86_400_000)
            .toISOString()
            .slice(0, 10),
        },
      ),
    );
    assert.equal(positiveId(review.user_id), userId);
    assert.deepEqual(review.scopes, ["api"]);
    assert.equal(review.active, true);
    assert.equal(review.revoked, false);
    const reviewToken = secret(review.token);
    assert.notEqual(reviewToken, bootstrap);
    assert.notEqual(reviewToken, clientSecret);
    const reviewUser = await gitLabRequest({
      path: "/api/v4/user",
      token: { kind: "private-token", value: reviewToken },
      signal,
    });
    assert.equal(reviewUser.status, 200);
    assert.equal(positiveId(record(reviewUser.value).id), userId);
    outcome = {
      ok: true,
      value: {
        configuration: {
          providerInstance: gitLabTestProfile.providerInstance,
          clientId,
          callbackUrl: gitLabTestProfile.productCallbackUrl,
        },
        clientSecret,
        nativeUser: { id: userId, login, password },
        group: { id: groupId, path: groupPath },
        sourceProject: { ...source, defaultBranch: "main" },
        controlProject: { ...control, ref: "main" },
        reviewToken,
      },
    };
  } catch (error) {
    outcome = { ok: false, error };
  }
  try {
    // Revocation has its own finite cleanup window even after caller cancellation.
    const credential = bootstrap;
    bootstrap = undefined;
    assert.ok(credential !== undefined);
    const cleanup = AbortSignal.timeout(15_000);
    const revoked = await gitLabRequest({
      path: "/api/v4/personal_access_tokens/self",
      method: "DELETE",
      token: { kind: "private-token", value: credential },
      signal: cleanup,
    });
    assert.equal(revoked.status, 204, "gitlab_fixture_bootstrap_revoke");
    const rejected = await gitLabRequest({
      path: "/api/v4/user",
      token: { kind: "private-token", value: credential },
      signal: cleanup,
    });
    assert.equal(
      rejected.status,
      401,
      "gitlab_fixture_bootstrap_still_authorized",
    );
  } catch (cleanup) {
    throw new AggregateError(
      outcome.ok ? [cleanup] : [outcome.error, cleanup],
      "gitlab_fixture_bootstrap_revocation_failed",
      { cause: cleanup },
    );
  }
  if (!outcome.ok) throw outcome.error;
  return outcome.value;
}
