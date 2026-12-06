import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { createServer as createNetServer, type Socket } from "node:net";
import { test } from "node:test";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import {
  AccountEligibility,
  AdmissionProfile,
  IdentityClosureService,
  IdentityService,
} from "@agent-teams/identity-contracts";
import { connectNodeAdapter } from "@connectrpc/connect-node";
import { createIdentitySessionAuthority } from "@reviewrouter/features-auth/identity/session";
import { createIdentityLifecycleAuthority } from "@reviewrouter/features-auth/identity/lifecycle";
import { createIdentityClosureAuthority } from "@reviewrouter/features-auth/identity/closure";
import { IdentityLifecycleDelivery } from "@reviewrouter/features-auth/identity/delivery";
import {
  CentralClosureFailure,
  type CentralSessionFacts,
} from "@reviewrouter/features-auth/central-session";

const scope = {
  authorityId: "integration",
  authorityIncarnation: "integration-one",
  consumerId: "review-router",
};
const accountId = "019abcde-0000-7000-8000-000000000001";
const statusCredential = {
  clientId: "status-client",
  clientSecret: "fixture-status-only",
};
const terminalCredential = {
  clientId: "terminal-client",
  clientSecret: "fixture-terminal-only",
};
const at = (ms: number) => timestampFromDate(new Date(ms));

async function fixture(closurePage?: {
  readonly participants: readonly {
    readonly account: {
      readonly accountId: string;
      readonly authorityIncarnation: string;
    };
    readonly closureRevision: bigint;
    readonly participantGeneration: bigint;
    readonly manifestVersion: number;
  }[];
  readonly nextAfterAccountId: string;
}) {
  let denied = false;
  let held = false;
  let heldGrant = false;
  let release: (() => void) | undefined;
  let started: (() => void) | undefined;
  let reads = 0;
  let reports = 0;
  const grants: string[] = [];
  const initialTime = Date.now();
  const status = () => ({
    account: { accountId, authorityIncarnation: scope.authorityIncarnation },
    consumerId: scope.consumerId,
    eligibility: denied
      ? AccountEligibility.SUSPENDED
      : AccountEligibility.ACTIVE,
    accountRevision: denied ? 2n : 1n,
    securityEpoch: denied ? 2n : 1n,
    attachmentGeneration: 1n,
    authenticationCutoff: at(0),
    reattachmentCutoff: at(0),
    observedAt: at(Date.now()),
    validUntil: at(Date.now() + 2_000),
  });
  const adapter = connectNodeAdapter({
    routes(router) {
      router.service(IdentityService, {
        resolveSelf(request, context) {
          assert.match(request.idempotencyKey, /^[0-9a-f-]{36}$/u);
          assert.equal(
            context.requestHeader.get("authorization"),
            "Bearer human-fixture",
          );
          return {
            status: status(),
            admission: {
              authoritySessionId: "provider-session",
              profile: AdmissionProfile.PROVIDER_SESSION_CONTROL_V1,
              policyId: "review-router-ordinary",
              policyVersion: 1,
              authenticatedAt: at(initialTime - 1_000),
              validUntil: at(initialTime + 20_000),
            },
          };
        },
        async getAccountStatus(request, context) {
          assert.equal(
            context.requestHeader.get("authorization"),
            "Bearer fixture-status-token",
          );
          assert.equal(request.account?.accountId, accountId);
          reads += 1;
          if (held) {
            started?.();
            await new Promise<void>((resolve) => {
              release = resolve;
              context.signal.addEventListener("abort", () => resolve(), {
                once: true,
              });
            });
          }
          return { status: status() };
        },
      });
      router.service(IdentityClosureService, {
        listPendingClosures(request, context) {
          assert.equal(
            context.requestHeader.get("authorization"),
            "Bearer fixture-terminal-token",
          );
          assert.equal(request.limit, 16);
          return closurePage !== undefined
            ? {
                participants: [...closurePage.participants],
                nextAfterAccountId: closurePage.nextAfterAccountId,
              }
            : {
                participants: [
                  {
                    account: {
                      accountId,
                      authorityIncarnation: scope.authorityIncarnation,
                    },
                    closureRevision: 4n,
                    participantGeneration: 1n,
                    manifestVersion: 1,
                  },
                ],
                nextAfterAccountId: "",
              };
        },
        reportClosure(request, context) {
          assert.equal(
            context.requestHeader.get("authorization"),
            "Bearer fixture-terminal-token",
          );
          assert.equal(request.participant?.account?.accountId, accountId);
          reports += 1;
          return { accepted: true };
        },
      });
    },
  });
  const server = createServer((request, response) => {
    if (request.url !== "/realms/integration/protocol/openid-connect/token") {
      void adapter(request, response);
      return;
    }
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) {
        assert.ok(Buffer.isBuffer(chunk));
        chunks.push(chunk);
      }
      const values = new URLSearchParams(
        Buffer.concat(chunks).toString("utf8"),
      );
      const terminal = values.get("client_id") === terminalCredential.clientId;
      const expected = terminal ? terminalCredential : statusCredential;
      assert.equal(values.get("grant_type"), "client_credentials");
      assert.equal(values.get("client_id"), expected.clientId);
      assert.equal(values.get("client_secret"), expected.clientSecret);
      const requested = terminal
        ? "identity.closure:participate"
        : "identity.status:read";
      assert.equal(values.get("scope"), requested);
      grants.push(requested);
      if (heldGrant) return;
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          access_token: terminal
            ? "fixture-terminal-token"
            : "fixture-status-token",
          token_type: "Bearer",
          scope: requested,
          expires_in: 300,
        }),
      );
    })().catch(() => {
      response.statusCode = 500;
      response.end();
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");
  const endpoint = `http://127.0.0.1:${address.port}`;
  return {
    config: {
      ...scope,
      endpoint,
      issuer: endpoint + "/realms/integration",
      transportSecurity: "loopback-test" as const,
      requestTimeoutMs: 5_000,
      maximumStatusAgeMs: 60_000,
      clockUncertaintyMs: 5,
      policyId: "review-router-ordinary",
      localSessionMaxAgeMs: 10_000,
      maximumLiveSessions: 2,
      statusCredential,
    },
    grants,
    get reads() {
      return reads;
    },
    get reports() {
      return reports;
    },
    deny() {
      denied = true;
    },
    holdGrant() {
      heldGrant = true;
    },
    hold() {
      held = true;
      return new Promise<void>((resolve) => {
        started = resolve;
      });
    },
    release() {
      held = false;
      release?.();
    },
    async close() {
      release?.();
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) =>
          error === undefined ? resolve() : reject(error),
        ),
      );
    },
  };
}

function facts(
  admission: Awaited<
    ReturnType<ReturnType<typeof createIdentitySessionAuthority>["resolve"]>
  >,
): CentralSessionFacts {
  return {
    ...admission.facts,
    sessionId: "local-session",
    tokenDigest: "a".repeat(64),
    userId: "existing-user",
    bindingId: "local-binding",
    bindingRevision: 1n,
    createdAt: new Date(),
    expiresAt: new Date(admission.facts.sessionDeadline),
    revokedAt: null,
  };
}

test("real session adapter refreshes before SQL, coalesces refresh and preserves the original proof", async () => {
  const peer = await fixture();
  const authority = createIdentitySessionAuthority(peer.config);
  try {
    const admission = await authority.resolve("human-fixture");
    const issued = facts(admission);
    const deadline = issued.sessionDeadline.getTime();
    assert.equal(
      admission.reserve(issued.tokenDigest, issued).activate(),
      true,
    );
    assert.equal(authority.use(issued.tokenDigest, issued)?.valid(), true);
    assert.equal(peer.reads, 0);
    await new Promise<void>((resolve) => setTimeout(resolve, 1_050));
    const started = peer.hold();
    const first = authority.prepare(issued.tokenDigest);
    const second = authority.prepare(issued.tokenDigest);
    await started;
    await new Promise<void>((resolve) => setTimeout(resolve, 1_050));
    assert.equal(authority.use(issued.tokenDigest, issued), undefined);
    peer.release();
    await Promise.all([first, second]);
    assert.equal(peer.reads, 1);
    assert.deepEqual(peer.grants, ["identity.status:read"]);
    assert.equal(issued.sessionDeadline.getTime(), deadline);
    assert.equal(authority.use(issued.tokenDigest, issued)?.valid(), true);
    peer.deny();
    await assert.rejects(authority.prepare(issued.tokenDigest));
    assert.equal(authority.use(issued.tokenDigest, issued), undefined);
  } finally {
    await authority.close();
    await peer.close();
  }
});

test("closure transport validates page ordering and exact full/partial cursors", async () => {
  const participant = (id: string) => ({
    account: {
      accountId: id,
      authorityIncarnation: scope.authorityIncarnation,
    },
    closureRevision: 4n,
    participantGeneration: 1n,
    manifestVersion: 1,
  });
  const unordered = await fixture({
    participants: [
      participant("019abcde-0000-7000-8000-000000000002"),
      participant("019abcde-0000-7000-8000-000000000001"),
    ],
    nextAfterAccountId: "",
  });
  const unorderedAuthority = createIdentityClosureAuthority({
    ...unordered.config,
    terminalCredential,
  });
  try {
    await assert.rejects(
      unorderedAuthority.listPending("", new AbortController().signal),
      (error: unknown) =>
        error instanceof CentralClosureFailure &&
        error.reason === "invalid-evidence",
    );
  } finally {
    await unorderedAuthority.close();
    await unordered.close();
  }

  const fullPage = Array.from({ length: 16 }, (_, index) =>
    participant(
      "019abcde-0000-7000-8000-" + (index + 1).toString(16).padStart(12, "0"),
    ),
  );
  const fullPageCursor = fullPage[fullPage.length - 1]?.account.accountId;
  assert.ok(fullPageCursor !== undefined);
  const validFullPage = await fixture({
    participants: fullPage,
    nextAfterAccountId: fullPageCursor,
  });
  const validFullAuthority = createIdentityClosureAuthority({
    ...validFullPage.config,
    terminalCredential,
  });
  try {
    const page = await validFullAuthority.listPending(
      "",
      new AbortController().signal,
    );
    assert.equal(page.participants.length, 16);
    assert.equal(page.nextAfterAccountId, fullPageCursor);
  } finally {
    await validFullAuthority.close();
    await validFullPage.close();
  }

  const invalidFullCursor = await fixture({
    participants: fullPage,
    nextAfterAccountId: fullPage[0]?.account.accountId ?? "",
  });
  const invalidFullAuthority = createIdentityClosureAuthority({
    ...invalidFullCursor.config,
    terminalCredential,
  });
  try {
    await assert.rejects(
      invalidFullAuthority.listPending("", new AbortController().signal),
      (error: unknown) =>
        error instanceof CentralClosureFailure &&
        error.reason === "invalid-evidence",
    );
  } finally {
    await invalidFullAuthority.close();
    await invalidFullCursor.close();
  }

  const oversizedPage = Array.from({ length: 17 }, (_, index) =>
    participant(
      "019abcde-0000-7000-8000-" + (index + 1).toString(16).padStart(12, "0"),
    ),
  );
  const oversizedCursor =
    oversizedPage[oversizedPage.length - 1]?.account.accountId;
  assert.ok(oversizedCursor !== undefined);
  const oversized = await fixture({
    participants: oversizedPage,
    nextAfterAccountId: oversizedCursor,
  });
  const oversizedAuthority = createIdentityClosureAuthority({
    ...oversized.config,
    terminalCredential,
  });
  try {
    await assert.rejects(
      oversizedAuthority.listPending("", new AbortController().signal),
      (error: unknown) =>
        error instanceof CentralClosureFailure &&
        error.reason === "invalid-evidence",
    );
  } finally {
    await oversizedAuthority.close();
    await oversized.close();
  }

  const invalidPartialCursor = await fixture({
    participants: [participant("019abcde-0000-7000-8000-000000000001")],
    nextAfterAccountId: "019abcde-0000-7000-8000-000000000001",
  });
  const invalidPartialAuthority = createIdentityClosureAuthority({
    ...invalidPartialCursor.config,
    terminalCredential,
  });
  try {
    await assert.rejects(
      invalidPartialAuthority.listPending("", new AbortController().signal),
      (error: unknown) =>
        error instanceof CentralClosureFailure &&
        error.reason === "invalid-evidence",
    );
  } finally {
    await invalidPartialAuthority.close();
    await invalidPartialCursor.close();
  }
});
test("forget and restart cannot restore authority from persisted rows or delayed status", async () => {
  const peer = await fixture();
  const authority = createIdentitySessionAuthority(peer.config);
  const restarted = createIdentitySessionAuthority(peer.config);
  try {
    const admission = await authority.resolve("human-fixture");
    const issued = facts(admission);
    assert.equal(
      admission.reserve(issued.tokenDigest, issued).activate(),
      true,
    );
    assert.equal(restarted.use(issued.tokenDigest, issued), undefined);
    const started = peer.hold();
    const rejected = assert.rejects(authority.prepare(issued.tokenDigest));
    await started;
    authority.forget(issued.tokenDigest);
    peer.release();
    await rejected;
    assert.equal(authority.use(issued.tokenDigest, issued), undefined);
  } finally {
    await Promise.all([authority.close(), restarted.close()]);
    await peer.close();
  }
});

test("status and terminal transports use distinct scopes and cancel before HTTP", async () => {
  const peer = await fixture();
  const lifecycle = createIdentityLifecycleAuthority(peer.config);
  const terminal = createIdentityClosureAuthority({
    ...peer.config,
    terminalCredential,
  });
  try {
    await assert.rejects(
      lifecycle.getAccountStatus({ ...scope, accountId }, AbortSignal.abort()),
    );
    assert.deepEqual(peer.grants, []);
    assert.equal(
      (
        await lifecycle.getAccountStatus(
          { ...scope, accountId },
          new AbortController().signal,
        )
      ).valid(),
      true,
    );
    const page = await terminal.listPending("", new AbortController().signal);
    const reference = page.participants[0];
    assert.ok(reference !== undefined);
    await terminal.reportRepairRequired(
      reference,
      new AbortController().signal,
    );
    await assert.rejects(
      terminal.reportRepairRequired(
        { ...reference, authorityIncarnation: "other" },
        new AbortController().signal,
      ),
    );
    assert.equal(peer.reports, 1);
    assert.deepEqual(peer.grants, [
      "identity.status:read",
      "identity.closure:participate",
      "identity.closure:participate",
    ]);
  } finally {
    await Promise.all([lifecycle.close(), terminal.close()]);
    await peer.close();
  }
});

test("HTTPS is mandatory by default and a hung credential response discards the live session", async () => {
  const peer = await fixture();
  const config = { ...peer.config, requestTimeoutMs: 1_000 };
  assert.throws(() =>
    createIdentitySessionAuthority({ ...config, transportSecurity: "https" }),
  );
  for (const delimiter of ["?", "#"]) {
    assert.throws(() =>
      createIdentitySessionAuthority({
        ...config,
        issuer: config.issuer + delimiter,
      }),
    );
  }
  const authority = createIdentitySessionAuthority(config);
  try {
    const admission = await authority.resolve("human-fixture");
    const issued = facts(admission);
    assert.equal(
      admission.reserve(issued.tokenDigest, issued).activate(),
      true,
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 1_050));
    peer.holdGrant();
    const started = performance.now();
    await assert.rejects(authority.prepare(issued.tokenDigest));
    assert.ok(performance.now() - started < 3_000);
    assert.equal(authority.use(issued.tokenDigest, issued), undefined);
  } finally {
    peer.release();
    await authority.close();
    await peer.close();
  }
});

test("the default NATS transport refuses a plaintext peer before authentication", async () => {
  let received = "";
  const sockets = new Set<Socket>();
  const server = createNetServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.on("data", (chunk) => {
      received += chunk.toString("utf8");
      socket.end();
    });
    socket.write(
      'INFO {"server_id":"fixture","version":"2.15.3","proto":1,"max_payload":8192,"auth_required":true,"tls_required":false}\r\n',
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");
  try {
    await assert.rejects(
      IdentityLifecycleDelivery.create({
        ...scope,
        address: `tls://127.0.0.1:${address.port}`,
        user: "fixture-user",
        password: "fixture-password",
        stream: "FIXTURE",
        durable: "review-router",
      }),
    );
    assert.equal(received, "");
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve, reject) =>
      server.close((error) =>
        error === undefined ? resolve() : reject(error),
      ),
    );
  }
});
