import { gitLabDotCom } from "@reviewrouter/shared/scm";
import { encryptGitLabPublisherCredential } from "@reviewrouter/features-auth";
import { describe, expect, it, vi } from "vitest";
import {
  GitLabPublisherRotationSweep,
  type GitLabPublisherRotationStore,
} from "./gitlab-publisher-rotation";

const env = {
  REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY:
    "synthetic-test-encryption-secret-at-least-32",
};
const provisioningId = "147f7ae7-4166-4244-9dcc-3306d1e77f76";
const rotationAttemptId = "147f7ae7-4166-4244-9dcc-3306d1e77f77";
const scope = {
  projectId: "42",
  workspaceId: "workspace",
  repositoryConnectionId: "repository",
  scmRepositoryIdentityId: "identity",
  fullName: "team/project",
  archived: false,
  userId: "user",
  authorizationId: "auth",
  authorizationRevision: 3,
  externalUserId: "7",
  bindingVersion: 1,
};

function fixture() {
  const now = new Date();
  const expiresAt = new Date(
    new Date(now.getTime() + 2 * 86_400_000).toISOString().slice(0, 10),
  );
  const replacementExpiry = new Date(now.getTime() + 30 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const credentialIdentity = {
    provisioningId,
    projectId: "42",
    accountId: "57",
    tokenId: "88",
    expiresAt,
  };
  const ciphertext = encryptGitLabPublisherCredential(
    credentialIdentity,
    "old-bot-token",
    env,
  );
  let claimed = false;
  const scoped = {
    readDue: vi.fn().mockResolvedValue({
      ...credentialIdentity,
      ciphertext,
      installationId: "installation",
    }),
    beginRotation: vi.fn(async () => {
      claimed = true;
      return rotationAttemptId;
    }),
    assertRotation: vi.fn(async () => {
      if (!claimed) throw new Error("not claimed");
    }),
    recordRotationToken: vi.fn(),
    recordRotationFile: vi.fn(),
    completeRotation: vi.fn(),
    requireRepair: vi.fn(),
    replace: vi.fn(),
  };
  const store = {
    candidates: vi.fn().mockResolvedValue([
      {
        id: "repository",
        projectId: "42",
        scmRepositoryIdentityId: "identity",
      },
    ]),
    forScope: vi.fn().mockReturnValue(scoped),
  };
  const lease = {
    userId: "user",
    authorizationId: "auth",
    externalUserId: "7",
    revision: 3,
    accessToken: "human-oauth",
    accessTokenExpiresAt: new Date(now.getTime() + 3_600_000),
    assertCurrent: vi.fn(async () => {
      if (claimed) throw new Error("completed lease no longer valid");
    }),
  };
  const scopes = { read: vi.fn().mockResolvedValue(scope) };
  const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
    const path = String(url);
    if (path.includes("/variables/REVIEWROUTER_GITLAB_"))
      return new Response(null, { status: 404 });
    if (path.includes("/variables/")) {
      const key = path.split("/").at(-1)!;
      return Response.json({
        key,
        value:
          key === "REVIEWROUTER_API_URL"
            ? "https://api.example"
            : "reviewrouter",
        environment_scope: "*",
        masked: false,
        protected: false,
        raw: true,
        variable_type: "env_var",
      });
    }
    if (path.endsWith("/members/all/57"))
      return Response.json({ id: 57, access_level: 30 });
    if (path.endsWith("/personal_access_tokens/self")) {
      const old =
        new Headers(init?.headers).get("private-token") === "old-bot-token";
      return Response.json({
        id: old ? 88 : 89,
        user_id: 57,
        active: true,
        revoked: false,
        scopes: ["api"],
        expires_at: old
          ? expiresAt.toISOString().slice(0, 10)
          : replacementExpiry,
      });
    }
    if (
      path.endsWith("/service_accounts/57/personal_access_tokens") &&
      init?.method === "POST"
    )
      return Response.json({
        id: 89,
        user_id: 57,
        token: "new-bot-token",
        active: true,
        revoked: false,
        scopes: ["api"],
        expires_at: replacementExpiry,
      });
    if (
      path.endsWith("/service_accounts/57/personal_access_tokens/88") &&
      init?.method === "DELETE"
    )
      return new Response(null, { status: 204 });
    throw new Error("unexpected provider request");
  });
  Object.assign(lease, { instance: gitLabDotCom(fetchImpl) });
  const sweep = new GitLabPublisherRotationSweep({
    store: store as unknown as GitLabPublisherRotationStore,
    scopes,
    leases: { acquireProject: vi.fn().mockResolvedValue(lease) },
    apiBaseUrl: "https://api.example",
    audience: "reviewrouter",
    env,
    now: () => now,
  });
  return { sweep, store, scoped, scopes, lease, fetchImpl };
}

describe("GitLab publisher rotation sweep", () => {
  it("revalidates the project and rotates the bot using a durable claim", async () => {
    const f = fixture();
    await expect(f.sweep.run(10)).resolves.toEqual({
      scanned: 1,
      rotated: 1,
      failed: 0,
    });
    expect(f.store.forScope).toHaveBeenCalledWith(scope);
    expect(f.scoped.assertRotation).toHaveBeenCalled();
    expect(f.scoped.replace).toHaveBeenCalledWith(
      expect.objectContaining({
        oldTokenId: "88",
        tokenId: "89",
        token: "new-bot-token",
        rotationAttemptId,
      }),
    );
    expect(f.scoped.replace.mock.invocationCallOrder[0]).toBeLessThan(
      f.scoped.completeRotation.mock.invocationCallOrder[0]!,
    );
    expect(f.scoped.requireRepair).not.toHaveBeenCalled();
  });
  it("does not mutate GitLab after the selected project changes", async () => {
    const f = fixture();
    f.scopes.read
      .mockResolvedValueOnce(scope)
      .mockResolvedValueOnce({ ...scope, bindingVersion: 2 });
    await expect(f.sweep.run(1)).resolves.toEqual({
      scanned: 1,
      rotated: 0,
      failed: 1,
    });
    expect(f.scoped.beginRotation).not.toHaveBeenCalled();
    expect(f.fetchImpl).not.toHaveBeenCalled();
  });
  it("waits for OAuth refresh before claiming a rotation on an expiring grant", async () => {
    const f = fixture();
    f.lease.accessTokenExpiresAt = new Date(Date.now() + 60_000);
    await expect(f.sweep.run(1)).resolves.toEqual({
      scanned: 1,
      rotated: 0,
      failed: 0,
    });
    expect(f.scoped.beginRotation).not.toHaveBeenCalled();
    expect(f.fetchImpl).not.toHaveBeenCalled();
  });
  it("fences an uncertain replacement and never retires the old token", async () => {
    const f = fixture();
    f.scoped.replace.mockRejectedValueOnce(new Error("database unavailable"));
    await expect(f.sweep.run(1)).resolves.toEqual({
      scanned: 1,
      rotated: 0,
      failed: 1,
    });
    expect(f.scoped.requireRepair).toHaveBeenCalledWith(
      expect.objectContaining({ attemptId: provisioningId }),
      rotationAttemptId,
    );
    expect(
      f.fetchImpl.mock.calls.some(
        ([url, init]) =>
          String(url).endsWith("/personal_access_tokens/88") &&
          init?.method === "DELETE",
      ),
    ).toBe(false);
  });
});
