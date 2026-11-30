/**
 * Read-only SQL witnesses for the actual GitLab product browser. These queries
 * never install a principal or inspect token ciphertext. Raw session and asset
 * records remain private; only successful named cases reach the public report.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { Pool } from "pg";
import type { BrowserContext } from "playwright-core";
import { session, token, missingEmail, type SessionRow } from "./browser.ts";
import { readActualSession } from "./actual-web-protocol.ts";
import { ownerAssets, personalWorkspace } from "./actual-web-database.ts";
import type { GitLabFixtureSeed } from "./gitlab-profile.ts";

export interface GitLabProductWitness {
  readonly cookie: string;
  readonly session: SessionRow;
  readonly assets: string;
  readonly workspaceId: string;
  readonly deadline: number;
}

export interface GitLabGrantWitness {
  readonly purpose: string;
  readonly nativeUserId: string;
  readonly login: string;
  readonly grantedScopes: string[];
  readonly revision: number;
  readonly status: string;
  readonly hasAccess: boolean;
  readonly hasRefresh: boolean;
  readonly accessTokenExpiresAt: Date;
  readonly inventoryRevision: number | null;
  readonly sessionDigest: string | null;
  readonly setupContext: unknown;
  readonly setupExpiresAt: Date | null;
}

/** Capture a genuine central session and its unchanged original finite deadline. */
export async function captureGitLabProductWitness(
  database: Pool,
  context: BrowserContext,
  signal: AbortSignal,
): Promise<GitLabProductWitness> {
  const cookie = await token(context);
  const row = await session(database, cookie);
  missingEmail(await readActualSession(context), row.expires_at);
  assert.equal(row.revoked_at, null);
  const deadline = Math.min(
    row.expires_at.getTime(),
    row.session_deadline.getTime(),
  );
  const assets = await ownerAssets(database, row.user_id);
  const workspaceId = await personalWorkspace(database, row.user_id);
  signal.throwIfAborted();
  assert.ok(Date.now() < deadline, "gitlab_fixture_original_session_deadline");
  return { cookie, session: row, assets, workspaceId, deadline };
}

/** OAuth changes must leave the original cookie, local owner and session intact. */
export async function assertGitLabProductWitness(
  database: Pool,
  context: BrowserContext,
  original: GitLabProductWitness,
  signal: AbortSignal,
): Promise<void> {
  assert.equal(await token(context), original.cookie);
  assert.deepEqual(await session(database, original.cookie), original.session);
  assert.equal(
    await ownerAssets(database, original.session.user_id),
    original.assets,
  );
  missingEmail(await readActualSession(context), original.session.expires_at);
  signal.throwIfAborted();
  assert.ok(
    Date.now() < original.deadline,
    "gitlab_fixture_original_session_deadline",
  );
}

/** Select nonsecret grant facts without reading either encrypted credential. */
export async function readGitLabGrants(
  database: Pool,
  original: GitLabProductWitness,
  seed: GitLabFixtureSeed,
): Promise<readonly GitLabGrantWitness[]> {
  const result = await database.query<GitLabGrantWitness>(
    'SELECT purpose,"nativeUserId",login,"grantedScopes",revision,status,' +
      '("encryptedAccessToken" IS NOT NULL) AS "hasAccess",' +
      '("encryptedRefreshToken" IS NOT NULL) AS "hasRefresh",' +
      '"accessTokenExpiresAt","inventoryRevision","sessionDigest","setupContext","setupExpiresAt" ' +
      'FROM "GitLabUserAuthorization" WHERE "userId"=$1 AND "providerInstance"=$2 AND "clientId"=$3 ORDER BY purpose',
    [
      original.session.user_id,
      seed.configuration.providerInstance,
      seed.configuration.clientId,
    ],
  );
  return result.rows;
}

/** Require exactly the native owner and purpose-scoped usable grant observed by SQL. */
export function assertGitLabActiveGrant(
  rows: readonly GitLabGrantWitness[],
  purpose: "inventory" | "setup",
  original: GitLabProductWitness,
  seed: GitLabFixtureSeed,
): GitLabGrantWitness {
  const matches = rows.filter((row) => row.purpose === purpose);
  assert.equal(matches.length, 1);
  const row = matches[0];
  assert.ok(row !== undefined);
  assert.equal(row.nativeUserId, seed.nativeUser.id);
  assert.equal(row.login, seed.nativeUser.login);
  assert.deepEqual(row.grantedScopes, [
    purpose === "inventory" ? "read_api" : "api",
  ]);
  assert.equal(row.status, "active");
  assert.equal(row.hasAccess, true);
  assert.equal(row.hasRefresh, purpose === "inventory");
  assert.ok(Number.isSafeInteger(row.revision) && row.revision >= 0);
  assert.ok(
    row.accessTokenExpiresAt instanceof Date &&
      row.accessTokenExpiresAt.getTime() > Date.now(),
  );
  if (purpose === "setup") {
    assert.equal(
      row.sessionDigest,
      createHash("sha256").update(original.session.id).digest("hex"),
    );
    assert.ok(row.setupExpiresAt instanceof Date);
    assert.ok(
      row.setupExpiresAt.getTime() <= original.deadline &&
        row.setupExpiresAt.getTime() > Date.now(),
    );
  }
  return row;
}

/** Confirm a persisted continuation belongs to this exact authenticated session. */
export async function assertGitLabIntent(input: {
  readonly database: Pool;
  readonly original: GitLabProductWitness;
  readonly seed: GitLabFixtureSeed;
  readonly state: string;
  readonly status: "cancelled" | "confirming" | "completed";
  readonly purpose: "inventory" | "setup";
  readonly workspaceId: string | null;
  readonly sourceUrl: string | null;
  readonly projectIds: readonly string[];
}): Promise<void> {
  const result = await input.database.query<{
    userId: string;
    sessionDigest: string;
    provider: string;
    purpose: string;
    status: string;
    hasVerifier: boolean;
    hasGrant: boolean;
    resumeContext: unknown;
  }>(
    'SELECT "userId","sessionDigest",provider,purpose,status,' +
      '("encryptedVerifier" IS NOT NULL) AS "hasVerifier",' +
      '("encryptedGrant" IS NOT NULL) AS "hasGrant","resumeContext" ' +
      'FROM "GitHubConnectionIntent" WHERE "stateDigest"=$1 AND "providerInstance"=$2 AND "clientId"=$3',
    [
      createHash("sha256").update(input.state).digest("hex"),
      input.seed.configuration.providerInstance,
      input.seed.configuration.clientId,
    ],
  );
  assert.equal(result.rows.length, 1);
  const row = result.rows[0];
  assert.ok(row !== undefined);
  assert.equal(row.userId, input.original.session.user_id);
  assert.equal(
    row.sessionDigest,
    createHash("sha256").update(input.original.session.id).digest("hex"),
  );
  assert.equal(row.provider, "gitlab");
  assert.equal(row.purpose, "gitlab-" + input.purpose);
  assert.equal(row.status, input.status);
  assert.equal(row.hasVerifier, false);
  assert.equal(row.hasGrant, input.status === "confirming");
  assert.deepEqual(row.resumeContext, {
    workspaceId: input.workspaceId,
    sourceUrl: input.sourceUrl,
    projectIds: [...input.projectIds],
  });
}

/** Keep native installation and selected repository facts stable across disconnect. */
export async function readGitLabInstalledInventory(
  database: Pool,
  original: GitLabProductWitness,
  seed: GitLabFixtureSeed,
): Promise<string> {
  const result = await database.query<{
    id: string;
    workspaceId: string;
    installedByUserId: string;
    sourceBaseUrl: string;
    namespacePath: string;
    selectedProjects: number;
    status: string;
    repositoryId: string;
    externalRepositoryId: string;
    fullName: string;
    selected: boolean;
  }>(
    'SELECT i.id,i."workspaceId",i."installedByUserId",i."sourceBaseUrl",i."namespacePath",' +
      'i."selectedProjects",i.status,r.id AS "repositoryId",r."externalRepositoryId",r."fullName",r.selected ' +
      'FROM "GitLabInstallation" i JOIN "RepositoryConnection" r ON r."gitlabInstallationId"=i.id ' +
      'WHERE i."workspaceId"=$1 AND i."sourceBaseUrl"=$2 AND i."namespacePath"=$3 ORDER BY r.id',
    [
      original.workspaceId,
      seed.configuration.providerInstance,
      seed.group.path,
    ],
  );
  assert.equal(result.rows.length, 1);
  const row = result.rows[0];
  assert.ok(row !== undefined);
  assert.equal(row.workspaceId, original.workspaceId);
  assert.equal(row.installedByUserId, original.session.user_id);
  assert.equal(row.sourceBaseUrl, seed.configuration.providerInstance);
  assert.equal(row.namespacePath, seed.group.path);
  assert.equal(row.selectedProjects, 1);
  assert.equal(row.status, "active");
  assert.equal(row.externalRepositoryId, seed.sourceProject.id);
  assert.equal(row.fullName, seed.sourceProject.path);
  assert.equal(row.selected, true);
  return JSON.stringify(result.rows);
}
