import { Agent as HttpAgent, request as httpRequest } from "node:http";
import { Agent as HttpsAgent, request as httpsRequest } from "node:https";
import {
  IdentityClosureService,
  IdentityService,
} from "@agent-teams/identity-contracts";
import { Code, ConnectError, createClient } from "@connectrpc/connect";
import { createConnectTransport } from "@connectrpc/connect-node";
import {
  IdentityIntegrationFailure,
  validateConnection,
  type IdentityConnectionConfiguration,
  type IdentityCredential,
} from "./configuration";

function parseObject(body: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(body);
    return typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** One bounded HTTP owner for public Connect calls and narrowly scoped grants. */
export class IdentityHttp {
  readonly identity;
  readonly closure;
  private readonly agent: HttpAgent | HttpsAgent;
  private readonly stop = new AbortController();
  private readonly pending = new Set<Promise<unknown>>();
  private closing: Promise<void> | undefined;
  private readonly timeoutMs: number;
  private readonly oidcEndpoint: string;

  constructor(config: IdentityConnectionConfiguration) {
    validateConnection(config);
    this.timeoutMs = config.requestTimeoutMs;
    this.oidcEndpoint = config.issuer + "/protocol/openid-connect/";
    const options = {
      keepAlive: true,
      maxSockets: 8,
      maxFreeSockets: 2,
      timeout: this.timeoutMs,
    };
    this.agent =
      config.transportSecurity === "loopback-test"
        ? new HttpAgent(options)
        : new HttpsAgent(options);
    const transport = createConnectTransport({
      baseUrl: config.endpoint,
      httpVersion: "1.1",
      nodeOptions: { agent: this.agent },
      readMaxBytes: 16_384,
      writeMaxBytes: 16_384,
    });
    this.identity = createClient(IdentityService, transport);
    this.closure = createClient(IdentityClosureService, transport);
  }

  get closed(): boolean {
    return this.stop.signal.aborted;
  }

  async run<T>(
    operation: (signal: AbortSignal) => Promise<T>,
    caller?: AbortSignal,
  ): Promise<T> {
    if (this.closed) throw new IdentityIntegrationFailure("unavailable");
    if (this.pending.size >= 64)
      throw new IdentityIntegrationFailure("capacity");
    const signal = AbortSignal.any([
      this.stop.signal,
      AbortSignal.timeout(this.timeoutMs),
      ...(caller === undefined ? [] : [caller]),
    ]);
    const work = Promise.resolve().then(async () => {
      signal.throwIfAborted();
      const value = await operation(signal);
      signal.throwIfAborted();
      return value;
    });
    this.pending.add(work);
    try {
      return await work;
    } catch (error) {
      if (error instanceof IdentityIntegrationFailure) throw error;
      if (error instanceof ConnectError) {
        if (
          [
            Code.PermissionDenied,
            Code.Unauthenticated,
            Code.FailedPrecondition,
          ].includes(error.code)
        )
          throw new IdentityIntegrationFailure("denied");
        if ([Code.InvalidArgument, Code.DataLoss].includes(error.code))
          throw new IdentityIntegrationFailure("invalid-evidence");
      }
      // Never propagate provider response bodies, tokens or transport diagnostics.
      throw new IdentityIntegrationFailure("unavailable");
    } finally {
      this.pending.delete(work);
    }
  }

  /** A bounded form post; only the closed status and body leave this method. */
  private async post(
    path: "token" | "revoke",
    fields: Readonly<Record<string, string>>,
    signal: AbortSignal,
  ): Promise<{ readonly status: number; readonly body: string }> {
    const address = new URL(this.oidcEndpoint + path);
    const body = new URLSearchParams(fields).toString();
    const request = address.protocol === "https:" ? httpsRequest : httpRequest;
    return new Promise((resolve, reject) => {
      const call = request(
        address,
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
          let size = 0;
          response.once("error", reject);
          response.on("data", (chunk: unknown) => {
            if (!Buffer.isBuffer(chunk) || (size += chunk.length) > 16_384) {
              response.destroy(
                new IdentityIntegrationFailure("invalid-evidence"),
              );
              return;
            }
            chunks.push(chunk);
          });
          response.once("end", () =>
            resolve({
              status: response.statusCode ?? 0,
              body: Buffer.concat(chunks).toString("utf8"),
            }),
          );
        },
      );
      call.once("error", reject);
      call.end(body);
    });
  }

  /**
   * Exchanges a one-time refresh token. `denied` only when Identity reports the
   * sign-in itself as over; every other failure leaves the outcome open.
   */
  async refresh(
    client: IdentityCredential,
    refreshToken: string,
    signal: AbortSignal,
  ): Promise<{ readonly accessToken: string; readonly refreshToken: string }> {
    const response = await this.post(
      "token",
      {
        grant_type: "refresh_token",
        client_id: client.clientId,
        client_secret: client.clientSecret,
        refresh_token: refreshToken,
      },
      signal,
    );
    const value = parseObject(response.body);
    if (response.status === 400 && value?.error === "invalid_grant")
      throw new IdentityIntegrationFailure("denied");
    if (
      response.status !== 200 ||
      typeof value?.access_token !== "string" ||
      typeof value.refresh_token !== "string" ||
      value.refresh_token === ""
    )
      throw new IdentityIntegrationFailure("unavailable");
    return {
      accessToken: value.access_token,
      refreshToken: value.refresh_token,
    };
  }

  /**
   * Ends this client's part of the one sign-in the token belongs to. Keycloak's
   * logout endpoint would also end the browser's shared session, and with it
   * every other product. A finished sign-in answers 200 as well.
   */
  async endSignIn(
    client: IdentityCredential,
    refreshToken: string,
    signal: AbortSignal,
  ): Promise<void> {
    const { status } = await this.post(
      "revoke",
      {
        client_id: client.clientId,
        client_secret: client.clientSecret,
        token: refreshToken,
        token_type_hint: "refresh_token",
      },
      signal,
    );
    if (status !== 200) throw new IdentityIntegrationFailure("unavailable");
  }

  async credential(
    value: IdentityCredential,
    scope: "identity.status:read" | "identity.closure:participate",
    signal: AbortSignal,
  ): Promise<string> {
    const response = await this.post(
      "token",
      {
        grant_type: "client_credentials",
        client_id: value.clientId,
        client_secret: value.clientSecret,
        scope,
      },
      signal,
    );
    if (response.status !== 200)
      throw new IdentityIntegrationFailure(
        response.status === 401 || response.status === 403
          ? "denied"
          : "unavailable",
      );
    const token = parseObject(response.body);
    if (
      typeof token?.access_token !== "string" ||
      token.access_token.length === 0 ||
      token.access_token.length > 8_192 ||
      /\s/u.test(token.access_token) ||
      token.token_type !== "Bearer" ||
      token.scope !== scope ||
      typeof token.expires_in !== "number" ||
      !Number.isSafeInteger(token.expires_in) ||
      token.expires_in <= 0
    )
      throw new IdentityIntegrationFailure("invalid-evidence");
    return token.access_token;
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
            else socket.once("close", () => resolve());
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
              () => reject(new IdentityIntegrationFailure("unavailable")),
              this.timeoutMs,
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
