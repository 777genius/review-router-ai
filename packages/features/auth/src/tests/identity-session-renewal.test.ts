import { once } from "node:events";
import { createServer } from "node:http";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import {
  AccountEligibility,
  AdmissionProfile,
  IdentityService,
} from "@agent-teams/identity-contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { connectNodeAdapter } from "@connectrpc/connect-node";
import { afterEach, describe, expect, it } from "vitest";
import type { CentralSessionRenewalStorePort } from "../application/ports/central-session-store-port";
import type { CentralSessionFacts } from "../domain/central-session";
import { createIdentitySessionAuthority } from "../infrastructure/identity/session";

const digest = "a".repeat(64);
const at = (ms: number) => timestampFromDate(new Date(ms));
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Identity with one-time refresh tokens: a second use ends the sign-in. */
async function identity(proofMs = 300_000) {
  const signedInAt = Date.now() - 60_000;
  const state = {
    current: "refresh-0",
    rotations: 0,
    ended: false,
    down: false,
    resolver: undefined as Code | undefined,
    revoked: [] as (string | null)[],
  };
  const connect = connectNodeAdapter({
    routes(router) {
      router.service(IdentityService, {
        resolveSelf() {
          if (state.resolver !== undefined)
            throw new ConnectError("refused", state.resolver);
          const now = Date.now();
          return {
            status: {
              account: {
                accountId: "019abcde-0000-7000-8000-000000000001",
                authorityIncarnation: "one",
              },
              consumerId: "reviewrouter",
              eligibility: AccountEligibility.ACTIVE,
              accountRevision: 1n,
              securityEpoch: 1n,
              attachmentGeneration: 1n,
              authenticationCutoff: at(0),
              reattachmentCutoff: at(0),
              observedAt: at(now),
              validUntil: at(now + 50_000),
            },
            admission: {
              authoritySessionId: "sign-in-1",
              profile: AdmissionProfile.PROVIDER_SESSION_CONTROL_V1,
              policyId: "ordinary",
              policyVersion: 1,
              authenticatedAt: at(signedInAt),
              validUntil: at(now + proofMs),
            },
          };
        },
      });
    },
  });
  const server = createServer((request, response) => {
    if (!request.url?.startsWith("/realms/")) {
      void connect(request, response);
      return;
    }
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const form = new URLSearchParams(Buffer.concat(chunks).toString());
      const token = form.get("refresh_token");
      if (request.url?.endsWith("/revoke")) {
        state.revoked.push(form.get("token"));
        response.writeHead(200).end();
        return;
      }
      if (state.down) {
        response.writeHead(503).end();
        return;
      }
      if (state.ended || token !== state.current) {
        state.ended = true;
        response.writeHead(400).end('{"error":"invalid_grant"}');
        return;
      }
      state.rotations += 1;
      state.current = `refresh-${state.rotations}`;
      response.end(
        JSON.stringify({
          access_token: "access",
          refresh_token: state.current,
        }),
      );
    })();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  cleanups.push(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const address = server.address();
  if (address === null || typeof address === "string")
    throw new Error("loopback_required");
  return { state, url: `http://127.0.0.1:${address.port}` };
}

/** One persisted session shared by every process of the test. */
function sharedStore() {
  const row = {
    refreshToken: "refresh-0" as string | null,
    claimedUntil: null as Date | null,
    facts: undefined as CentralSessionFacts | undefined,
  };
  const store: CentralSessionRenewalStorePort = {
    async claimRenewal() {
      if (row.refreshToken === null) return null;
      if (row.claimedUntil !== null) return "busy";
      row.claimedUntil = new Date(Date.now() + 30_000);
      return {
        refreshToken: row.refreshToken,
        claimedUntil: row.claimedUntil,
      };
    },
    async releaseRenewal() {
      row.claimedUntil = null;
    },
    async saveRenewal(_digest, _claimedUntil, refreshToken) {
      row.refreshToken = refreshToken;
      row.claimedUntil = null;
      return true;
    },
    async renewSession(tokenDigest, admission) {
      row.facts = {
        ...admission,
        sessionId: "session-1",
        tokenDigest,
        userId: "user-1",
        bindingId: "binding-1",
        bindingRevision: 1n,
        createdAt: new Date(1_000),
        expiresAt: admission.sessionDeadline,
        revokedAt: null,
      };
      return row.facts;
    },
    async endRenewal() {
      row.refreshToken = null;
    },
  };
  return { row, store };
}

function webProcess(url: string, store?: CentralSessionRenewalStorePort) {
  const authority = createIdentitySessionAuthority(
    {
      endpoint: url,
      issuer: url + "/realms/test",
      transportSecurity: "loopback-test",
      authorityId: "identity",
      authorityIncarnation: "one",
      consumerId: "reviewrouter",
      policyId: "ordinary",
      requestTimeoutMs: 2_000,
      maximumStatusAgeMs: 60_000,
      clockUncertaintyMs: 5,
      localSessionMaxAgeMs: 300_000,
      maximumLiveSessions: 10,
      statusCredential: { clientId: "status", clientSecret: "TEST_status" },
    },
    {
      client: { clientId: "web", clientSecret: "TEST_web" },
      ...(store === undefined ? {} : { renewalStore: store }),
    },
  );
  cleanups.push(() => authority.close());
  return authority;
}

describe("server-side session renewal", () => {
  it("restores a session in a restarted process with one rotation for parallel requests", async () => {
    const { state, url } = await identity();
    const { row, store } = sharedStore();
    const restarted = webProcess(url, store);
    await Promise.all(
      Array.from({ length: 6 }, () => restarted.prepare(digest)),
    );
    expect(state.rotations).toBe(1);
    expect(row.refreshToken).toBe("refresh-1");
    if (!row.facts) throw new Error("renewed_session_required");
    expect(restarted.use(digest, row.facts)?.valid()).toBe(true);
    await restarted.prepare(digest);
    expect(state.rotations).toBe(1);
  });

  it("never presents one token twice from two processes", async () => {
    const { state, url } = await identity();
    const { row, store } = sharedStore();
    const processes = [webProcess(url, store), webProcess(url, store)];
    await Promise.all(processes.map((process) => process.prepare(digest)));
    expect(state).toMatchObject({ rotations: 2, ended: false });
    if (!row.facts) throw new Error("renewed_session_required");
    for (const process of processes)
      expect(process.use(digest, row.facts)?.valid()).toBe(true);
  });

  it("renews before the proof ends without disturbing requests in progress", async () => {
    // Shorter than the renewal margin, so every request renews.
    const { state, url } = await identity(30_000);
    const { row, store } = sharedStore();
    const authority = webProcess(url, store);
    await authority.prepare(digest);
    const first = row.facts;
    if (!first) throw new Error("renewed_session_required");
    const inProgress = authority.use(digest, first);
    await authority.prepare(digest);
    expect(state.rotations).toBe(2);
    expect(inProgress?.valid()).toBe(true);
    // Read before the renewal committed, checked after it.
    expect(authority.use(digest, first)?.valid()).toBe(true);

    state.down = true;
    await authority.prepare(digest);
    expect(inProgress?.valid()).toBe(true);
    expect(row).toMatchObject({
      refreshToken: "refresh-2",
      claimedUntil: null,
    });
  });

  it("reports an outage instead of ending the session, then recovers", async () => {
    const { state, url } = await identity();
    const { row, store } = sharedStore();
    const authority = webProcess(url, store);
    state.down = true;
    await expect(authority.prepare(digest)).rejects.toMatchObject({
      reason: "unavailable",
    });
    state.down = false;
    // The rotated token survives a failure of the step after it.
    state.resolver = Code.Unavailable;
    await expect(authority.prepare(digest)).rejects.toMatchObject({
      reason: "unavailable",
    });
    expect(row.refreshToken).toBe("refresh-1");
    state.resolver = undefined;
    await authority.prepare(digest);
    if (!row.facts) throw new Error("renewed_session_required");
    expect(authority.use(digest, row.facts)?.valid()).toBe(true);
  });

  it("ends the session when Identity ended the sign-in", async () => {
    const { state, url } = await identity(30_000);
    const { row, store } = sharedStore();
    const authority = webProcess(url, store);
    await authority.prepare(digest);
    if (!row.facts) throw new Error("renewed_session_required");
    const inProgress = authority.use(digest, row.facts);
    state.ended = true;
    await authority.prepare(digest);
    expect(row.refreshToken).toBeNull();
    expect(inProgress?.valid()).toBe(false);
    expect(authority.use(digest, row.facts)).toBeUndefined();
  });

  it("denies a refused account at once but keeps the session for a passing refusal", async () => {
    const { state, url } = await identity(30_000);
    const { row, store } = sharedStore();
    const authority = webProcess(url, store);
    await authority.prepare(digest);
    if (!row.facts) throw new Error("renewed_session_required");
    const inProgress = authority.use(digest, row.facts);
    state.resolver = Code.PermissionDenied;
    await authority.prepare(digest);
    expect(inProgress?.valid()).toBe(false);
    expect(authority.use(digest, row.facts)).toBeUndefined();
    state.resolver = undefined;
    await authority.prepare(digest);
    expect(authority.use(digest, row.facts)?.valid()).toBe(true);
  });

  it("revokes only this client's token, also after renewal was turned off", async () => {
    const { state, url } = await identity();
    const withoutRenewal = webProcess(url);
    await withoutRenewal.prepare(digest);
    expect(state.rotations).toBe(0);
    await withoutRenewal.endSignIn("refresh-7");
    expect(state.revoked).toEqual(["refresh-7"]);
  });
});
