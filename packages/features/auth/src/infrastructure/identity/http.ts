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
} from "./configuration.ts";

/** One bounded HTTP owner for public Connect calls and narrowly scoped grants. */
export class IdentityHttp {
  readonly identity;
  readonly closure;
  private readonly agent: HttpAgent | HttpsAgent;
  private readonly stop = new AbortController();
  private readonly pending = new Set<Promise<unknown>>();
  private closing: Promise<void> | undefined;
  private readonly timeoutMs: number;
  private readonly tokenEndpoint: URL;

  constructor(config: IdentityConnectionConfiguration) {
    validateConnection(config);
    this.timeoutMs = config.requestTimeoutMs;
    this.tokenEndpoint = new URL(config.issuer);
    this.tokenEndpoint.pathname += "/protocol/openid-connect/token";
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

  async credential(
    value: IdentityCredential,
    scope: "identity.status:read" | "identity.closure:participate",
    signal: AbortSignal,
  ): Promise<string> {
    const body = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: value.clientId,
      client_secret: value.clientSecret,
      scope,
    }).toString();
    const request =
      this.tokenEndpoint.protocol === "https:" ? httpsRequest : httpRequest;
    const bytes = await new Promise<Buffer>((resolve, reject) => {
      const call = request(
        this.tokenEndpoint,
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
          if (response.statusCode !== 200) {
            response.destroy(
              new IdentityIntegrationFailure(
                response.statusCode === 401 || response.statusCode === 403
                  ? "denied"
                  : "unavailable",
              ),
            );
            return;
          }
          response.on("data", (chunk: unknown) => {
            if (!Buffer.isBuffer(chunk) || (size += chunk.length) > 16_384) {
              response.destroy(
                new IdentityIntegrationFailure("invalid-evidence"),
              );
              return;
            }
            chunks.push(chunk);
          });
          response.once("end", () => resolve(Buffer.concat(chunks)));
        },
      );
      call.once("error", reject);
      call.end(body);
    });
    let token: unknown;
    try {
      token = JSON.parse(bytes.toString("utf8"));
    } catch {
      throw new IdentityIntegrationFailure("invalid-evidence");
    }
    if (
      token === null ||
      typeof token !== "object" ||
      !("access_token" in token) ||
      typeof token.access_token !== "string" ||
      token.access_token.length === 0 ||
      token.access_token.length > 8_192 ||
      /\s/u.test(token.access_token) ||
      !("token_type" in token) ||
      token.token_type !== "Bearer" ||
      !("scope" in token) ||
      token.scope !== scope ||
      !("expires_in" in token) ||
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
