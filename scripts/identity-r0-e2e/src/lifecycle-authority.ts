import assert from "node:assert/strict";
import { Agent, request } from "node:http";
import { IdentityService } from "@agent-teams/identity-contracts";
import { createClient, type Client } from "@connectrpc/connect";
import { createConnectTransport } from "@connectrpc/connect-node";
import {
  CentralLifecycleFailure,
  observeCentralLifecycleStatus,
  type CentralAccountReference,
  type CentralLifecycleAuthorityPort,
  type CentralLifecycleObservation,
} from "@reviewrouter/features-auth/central-session";
import {
  clockUncertaintyMilliseconds,
  identityOrigin,
  issuer,
} from "./config.ts";
import {
  decodeLifecycleStatus,
  lifecycleScope,
  lifecycleWorkloadClientId,
} from "./lifecycle-wire.ts";
import { writeLifecycleMarker } from "./lifecycle-markers.ts";

/**
 * The separate TEST workload credential has only public identity.status:read scope.
 * One owned HTTP agent and abort boundary cover token acquisition and public Connect;
 * no terminal-purpose token, private producer method or persisted positive lease is used.
 */
export class TestCentralLifecycleAuthority implements CentralLifecycleAuthorityPort {
  readonly scope = lifecycleScope;
  private readonly agent = new Agent({
    keepAlive: true,
    maxSockets: 2,
    maxFreeSockets: 1,
    timeout: 5_000,
  });
  private readonly stop = new AbortController();
  private readonly pending = new Set<Promise<unknown>>();
  private readonly client: Client<typeof IdentityService>;
  private closing: Promise<void> | undefined;

  constructor(private readonly secret: string) {
    assert.match(secret, /^[0-9a-f]{64}$/u);
    const endpoint = new URL(identityOrigin);
    assert.equal(endpoint.origin, "http://127.0.0.1:18183");
    this.client = createClient(
      IdentityService,
      createConnectTransport({
        baseUrl: endpoint.origin,
        httpVersion: "1.1",
        nodeOptions: { agent: this.agent },
        readMaxBytes: 16_384,
        writeMaxBytes: 16_384,
      }),
    );
  }

  private async credential(signal: AbortSignal): Promise<string> {
    const body = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: lifecycleWorkloadClientId,
      client_secret: this.secret,
      scope: "identity.status:read",
    }).toString();
    const raw = await new Promise<Buffer>((resolve, reject) => {
      const call = request(
        new URL(issuer + "/protocol/openid-connect/token"),
        {
          method: "POST",
          agent: this.agent,
          signal,
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            "content-length": Buffer.byteLength(body),
          },
        },
        (response) => {
          const chunks: Buffer[] = [];
          let bytes = 0;
          if (response.statusCode !== 200) {
            response.destroy(
              new CentralLifecycleFailure("delivery-incomplete"),
            );
          }
          response.on("data", (chunk: unknown) => {
            if (!Buffer.isBuffer(chunk) || (bytes += chunk.length) > 16_384) {
              response.destroy(new CentralLifecycleFailure("invalid-evidence"));
              return;
            }
            chunks.push(chunk);
          });
          response.once("error", reject);
          response.once("end", () => {
            if (response.statusCode !== 200)
              reject(new CentralLifecycleFailure("delivery-incomplete"));
            else resolve(Buffer.concat(chunks));
          });
        },
      );
      call.once("error", reject);
      call.end(body);
    });
    const value: unknown = JSON.parse(raw.toString("utf8"));
    assert.ok(
      value !== null &&
        typeof value === "object" &&
        "token_type" in value &&
        "scope" in value &&
        "access_token" in value,
    );
    assert.equal(value.token_type, "Bearer");
    assert.equal(value.scope, "identity.status:read");
    assert.ok(
      typeof value.access_token === "string" &&
        value.access_token.length > 0 &&
        value.access_token.length <= 16_384 &&
        !/\s/u.test(value.access_token),
    );
    return value.access_token;
  }

  async getAccountStatus(
    reference: CentralAccountReference,
    signal: AbortSignal,
  ): Promise<CentralLifecycleObservation> {
    const accountId = reference.accountId;
    if (
      reference.authorityId !== this.scope.authorityId ||
      reference.authorityIncarnation !== this.scope.authorityIncarnation ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(
        accountId,
      )
    )
      throw new CentralLifecycleFailure("scope-conflict");
    this.stop.signal.throwIfAborted();
    const requestStarted = performance.now();
    const requestSignal = AbortSignal.any([
      signal,
      this.stop.signal,
      AbortSignal.timeout(5_000),
    ]);
    const work = (async () => {
      await writeLifecycleMarker("statusRequest");
      const credential = await this.credential(requestSignal);
      const response = await this.client.getAccountStatus(
        {
          account: {
            accountId,
            authorityIncarnation: this.scope.authorityIncarnation,
          },
        },
        {
          signal: requestSignal,
          timeoutMs: 5_000,
          headers: { authorization: "Bearer " + credential },
        },
      );
      if (response.status === undefined)
        throw new CentralLifecycleFailure("invalid-evidence");
      const status = decodeLifecycleStatus(response.status);
      if (status.accountId !== accountId)
        throw new CentralLifecycleFailure("scope-conflict");
      const observation = observeCentralLifecycleStatus(
        status,
        requestStarted,
        {
          monotonicMilliseconds: () => performance.now(),
          wallMilliseconds: () => Date.now(),
        },
        {
          maximumStatusAgeMilliseconds: 60_000,
          clockUncertaintyMilliseconds,
        },
      );
      return Object.freeze({
        status: observation.status,
        expiresAt: new Date(observation.expiresAt.getTime()),
        valid: () =>
          !signal.aborted && !this.stop.signal.aborted && observation.valid(),
      });
    })();
    this.pending.add(work);
    try {
      return await work;
    } catch (error) {
      throw new CentralLifecycleFailure(
        error instanceof CentralLifecycleFailure
          ? error.reason
          : "delivery-incomplete",
      );
    } finally {
      this.pending.delete(work);
    }
  }

  close(): Promise<void> {
    this.closing ??= (async () => {
      this.stop.abort();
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
            else socket.once("close", resolve);
          }),
      );
      this.agent.destroy();
      await Promise.allSettled([...this.pending]);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          Promise.all(closed),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(
              () => reject(new CentralLifecycleFailure("delivery-incomplete")),
              5_000,
            );
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    })();
    return this.closing;
  }
}
