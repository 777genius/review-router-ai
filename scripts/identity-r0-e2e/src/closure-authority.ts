import assert from "node:assert/strict";
import { Agent } from "node:http";
import {
  ClosureReceiptOutcome,
  IdentityClosureService,
  type ClosureParticipantReference,
} from "@agent-teams/identity-contracts";
import {
  Code,
  ConnectError,
  createClient,
  type Client,
} from "@connectrpc/connect";
import { createConnectTransport } from "@connectrpc/connect-node";
import {
  CentralClosureFailure,
  centralClosurePageLimit,
  type CentralClosureAuthorityPort,
  type CentralClosurePage,
  type CentralClosureReference,
} from "@reviewrouter/features-auth/central-session";
import {
  authorityId,
  identityOrigin,
  incarnation,
  issuer,
  terminalClientId,
} from "./config.ts";

const accountId =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

function decode(value: ClosureParticipantReference): CentralClosureReference {
  if (
    value.account === undefined ||
    value.account.authorityIncarnation !== incarnation ||
    !accountId.test(value.account.accountId) ||
    value.closureRevision <= 0n ||
    value.closureRevision > 9_223_372_036_854_775_807n ||
    value.participantGeneration <= 0n ||
    value.participantGeneration > 9_223_372_036_854_775_807n ||
    value.manifestVersion !== 1
  )
    throw new CentralClosureFailure("invalid-evidence");
  return {
    authorityId,
    authorityIncarnation: incarnation,
    accountId: value.account.accountId,
    closureRevision: value.closureRevision,
    participantGeneration: value.participantGeneration,
    manifestVersion: value.manifestVersion,
  };
}

function encode(value: CentralClosureReference) {
  const participant = {
    account: {
      accountId: value.accountId,
      authorityIncarnation: value.authorityIncarnation,
    },
    closureRevision: value.closureRevision,
    participantGeneration: value.participantGeneration,
    manifestVersion: value.manifestVersion,
  };
  // The generated message has a metadata field; validate the actual domain
  // tuple directly instead of manufacturing generated runtime identity.
  if (
    value.authorityId !== authorityId ||
    value.authorityIncarnation !== incarnation ||
    !accountId.test(value.accountId) ||
    value.manifestVersion !== 1 ||
    value.closureRevision <= 0n ||
    value.closureRevision > 9_223_372_036_854_775_807n ||
    value.participantGeneration <= 0n ||
    value.participantGeneration > 9_223_372_036_854_775_807n
  )
    throw new CentralClosureFailure("invalid-evidence");
  return participant;
}

async function credential(
  secret: string,
  signal: AbortSignal,
): Promise<string> {
  assert.match(
    secret,
    /^[0-9a-f]{64}$/u,
    "Requires the separate generated TEST terminal secret",
  );
  const response = await fetch(issuer + "/protocol/openid-connect/token", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: terminalClientId,
      client_secret: secret,
      scope: "identity.closure:participate",
    }),
  });
  const reader = response.body?.getReader();
  if (reader === undefined) throw new Error("R5 terminal grant has no body");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    assert.equal(response.status, 200);
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      assert.ok(size <= 16_384);
      chunks.push(next.value);
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
  const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  assert.ok(
    value !== null &&
      typeof value === "object" &&
      "access_token" in value &&
      "token_type" in value &&
      "scope" in value,
  );
  assert.equal(value.token_type, "Bearer");
  assert.equal(value.scope, "identity.closure:participate");
  assert.ok(
    typeof value.access_token === "string" &&
      value.access_token.length > 0 &&
      value.access_token.length <= 16_384,
  );
  return value.access_token;
}

/** TEST adapter over the exact public packed candidate, never a product-private API. */
export class TestCentralClosureAuthority implements CentralClosureAuthorityPort {
  readonly authorityId = authorityId;
  readonly authorityIncarnation = incarnation;
  private readonly agent = new Agent({
    keepAlive: true,
    maxSockets: 2,
    maxFreeSockets: 1,
    timeout: 5_000,
  });
  private readonly interruption = new AbortController();
  private readonly pending = new Set<Promise<unknown>>();
  private readonly client: Client<typeof IdentityClosureService>;

  private constructor(
    private readonly accessToken: string,
    endpoint: string,
  ) {
    const address = new URL(endpoint);
    assert.ok(
      address.protocol === "http:" &&
        address.hostname === "127.0.0.1" &&
        address.pathname === "/" &&
        address.search === "" &&
        address.hash === "" &&
        address.username === "" &&
        address.password === "",
    );
    this.client = createClient(
      IdentityClosureService,
      createConnectTransport({
        baseUrl: address.origin,
        httpVersion: "1.1",
        nodeOptions: { agent: this.agent },
        readMaxBytes: 16_384,
        writeMaxBytes: 16_384,
      }),
    );
  }

  static async create(
    secret: string,
    signal: AbortSignal,
    endpoint = identityOrigin,
  ): Promise<TestCentralClosureAuthority> {
    return new TestCentralClosureAuthority(
      await credential(secret, signal),
      endpoint,
    );
  }

  private options(signal: AbortSignal) {
    this.interruption.signal.throwIfAborted();
    return {
      headers: { authorization: "Bearer " + this.accessToken },
      signal: AbortSignal.any([signal, this.interruption.signal]),
      timeoutMs: 5_000,
    };
  }

  private async call<T>(operation: () => Promise<T>): Promise<T> {
    const work = operation();
    this.pending.add(work);
    try {
      return await work;
    } catch (error) {
      if (!(error instanceof ConnectError)) throw error;
      const denied =
        error.code === Code.PermissionDenied ||
        error.code === Code.Unauthenticated;
      const invalid =
        error.code === Code.InvalidArgument || error.code === Code.DataLoss;
      throw new CentralClosureFailure(
        denied ? "denied" : invalid ? "invalid-evidence" : "unavailable",
      );
    } finally {
      this.pending.delete(work);
    }
  }

  private page(value: {
    participants: readonly ClosureParticipantReference[];
    nextAfterAccountId: string;
  }): CentralClosurePage {
    if (
      value.participants.length > centralClosurePageLimit ||
      (value.nextAfterAccountId !== "" &&
        !accountId.test(value.nextAfterAccountId))
    )
      throw new CentralClosureFailure("invalid-evidence");
    return {
      participants: value.participants.map(decode),
      nextAfterAccountId: value.nextAfterAccountId,
    };
  }

  async listPending(
    afterAccountId: string,
    signal: AbortSignal,
  ): Promise<CentralClosurePage> {
    return this.page(
      await this.call(() =>
        this.client.listPendingClosures(
          { limit: centralClosurePageLimit, afterAccountId },
          this.options(signal),
        ),
      ),
    );
  }

  async listRepairRequired(signal: AbortSignal): Promise<CentralClosurePage> {
    return this.page(
      await this.call(() =>
        this.client.listRepairRequiredClosures(
          { limit: centralClosurePageLimit, afterAccountId: "" },
          this.options(signal),
        ),
      ),
    );
  }

  async reportRepairRequired(
    reference: CentralClosureReference,
    signal: AbortSignal,
  ): Promise<void> {
    const participant = encode(reference);
    const result = await this.call(() =>
      this.client.reportClosure(
        { participant, outcome: ClosureReceiptOutcome.REPAIR_REQUIRED },
        this.options(signal),
      ),
    );
    if (result.accepted !== true)
      throw new CentralClosureFailure("invalid-evidence");
  }

  async close(): Promise<void> {
    this.interruption.abort();
    const sockets = new Set(
      [
        ...Object.values(this.agent.sockets),
        ...Object.values(this.agent.freeSockets),
      ].flatMap((value) => value ?? []),
    );
    const closed = [...sockets].map(
      (socket) =>
        new Promise<void>((resolve) => {
          if (socket.closed) resolve();
          else
            socket.once("close", () => {
              resolve();
            });
        }),
    );
    this.agent.destroy();
    await Promise.allSettled([...this.pending]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.all(closed),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            reject(new Error("R5 terminal connections did not close"));
          }, 5_000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}
