import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { Agent as HttpsAgent } from "node:https";
import type { LookupFunction } from "node:net";
import { Agent, buildConnector, fetch as undiciFetch } from "undici";
import type { AddressPolicy } from "./address-policy";
import { parsePublicHttpsUrl } from "./public-url";
import {
  findSafeOutboundError,
  SafeOutboundError,
} from "./safe-outbound-error";

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export type ResolveAddresses = (
  hostname: string,
  callback: (
    error: NodeJS.ErrnoException | null,
    addresses: LookupAddress[],
  ) => void,
) => void;

export type SafeOutboundOptions = {
  readonly isAddressAllowed: AddressPolicy;
  readonly timeoutMs?: number;
  readonly maxResponseBytes?: number;
  readonly resolve?: ResolveAddresses;
  /** Test seam: a local TLS server stands in for the remote host. */
  readonly testConnect?: { readonly port: number; readonly ca: string };
};

const resolveWithSystemDns: ResolveAddresses = (hostname, callback) =>
  dnsLookup(hostname, { all: true, verbatim: true }, callback);

/**
 * The address is checked inside the socket lookup, so the checked address is
 * the connected one and a rebinding answer cannot slip in between. Every
 * resolved address must pass.
 */
export function createGuardedLookup(
  isAddressAllowed: AddressPolicy,
  resolve: ResolveAddresses = resolveWithSystemDns,
): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname, (error, addresses) => {
      if (error) return callback(error, "");
      if (
        addresses.length === 0 ||
        !addresses.every(({ address }) => isAddressAllowed(address))
      )
        return callback(new SafeOutboundError("address_blocked"), "");
      if (options.all) return callback(null, addresses);
      return callback(null, addresses[0]!.address, addresses[0]!.family);
    });
  };
}

/**
 * `fetch` for hosts chosen by users. One connection per request, no proxy from
 * the environment, redirects refused, one deadline for the whole exchange and
 * a cap on the decoded response size.
 */
export function createGuardedFetch(options: SafeOutboundOptions): typeof fetch {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const connect = buildConnector({
    lookup: createGuardedLookup(options.isAddressAllowed, options.resolve),
    // Shorter than the total deadline, so a dead host is reported as unsent.
    timeout: Math.ceil(timeoutMs / 2),
    maxCachedSessions: 0,
    ...(options.testConnect ? { ca: options.testConnect.ca } : {}),
  });
  const dispatcher = new Agent({
    pipelining: 0,
    connect: (target, callback) => {
      connect(
        options.testConnect
          ? { ...target, port: String(options.testConnect.port) }
          : target,
        (error, socket) => {
          if (error) return callback(toConnectError(error), null);
          return callback(null, socket!);
        },
      );
    },
  });

  const guarded = async (
    input: Parameters<typeof fetch>[0],
    init?: RequestInit,
  ): Promise<Response> => {
    if (typeof input !== "string" && !(input instanceof URL))
      throw new SafeOutboundError("url_invalid");
    const url = parsePublicHttpsUrl(input);
    const deadline = AbortSignal.timeout(timeoutMs);
    let response: Awaited<ReturnType<typeof undiciFetch>>;
    try {
      response = await undiciFetch(url, {
        ...(init as Parameters<typeof undiciFetch>[1]),
        dispatcher,
        redirect: "manual",
        signal: init?.signal
          ? AbortSignal.any([init.signal, deadline])
          : deadline,
      });
    } catch (error) {
      throw findSafeOutboundError(error) ?? error;
    }
    if (REDIRECT_STATUSES.has(response.status)) {
      await response.body?.cancel();
      throw new SafeOutboundError(
        "redirect_refused",
        redirectOrigin(response.headers.get("location"), url),
      );
    }
    return new Response(
      response.body ? capped(response.body, maxBytes) : null,
      {
        status: response.status,
        statusText: response.statusText,
        headers: [...response.headers],
      },
    );
  };
  return guarded;
}

/**
 * The same rules for libraries that speak `node:https` (openid-client). Node
 * skips the lookup for IP literals, so the host and port are checked again
 * before every connection.
 */
export function createGuardedHttpsAgent(
  options: Pick<
    SafeOutboundOptions,
    "isAddressAllowed" | "resolve" | "timeoutMs" | "maxResponseBytes"
  >,
): HttpsAgent {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const agent = new HttpsAgent({
    keepAlive: false,
    maxCachedSessions: 0,
    lookup: createGuardedLookup(options.isAddressAllowed, options.resolve),
  });
  const createConnection = agent.createConnection.bind(agent);
  agent.createConnection = (connectOptions, callback) => {
    assertPublicTarget(connectOptions);
    const socket = createConnection(connectOptions, callback);
    if (!socket) throw new SafeOutboundError("connect_failed");
    const deadline = setTimeout(
      () => socket.destroy(new Error("safe_outbound_deadline")),
      timeoutMs,
    );
    deadline.unref();
    let received = 0;
    socket.on("data", (chunk: Buffer) => {
      received += chunk.length;
      if (received > maxBytes)
        socket.destroy(new SafeOutboundError("response_too_large"));
    });
    socket.once("close", () => clearTimeout(deadline));
    return socket;
  };
  return agent;
}

function assertPublicTarget(options: {
  readonly host?: string | null | undefined;
  readonly port?: number | string | null | undefined;
  readonly path?: string | null | undefined;
}): void {
  // `path` here names a local socket, never the request path.
  if (options.path) throw new SafeOutboundError("url_invalid");
  parsePublicHttpsUrl(`https://${options.host ?? ""}:${options.port ?? ""}`);
}

function toConnectError(error: Error & { code?: string }): SafeOutboundError {
  const known = findSafeOutboundError(error);
  if (known) return known;
  const code = error.code ?? "";
  return new SafeOutboundError(
    /CERT|SELF_SIGNED|^ERR_TLS|^ERR_SSL|UNABLE_TO_VERIFY/.test(code)
      ? "tls_invalid"
      : "connect_failed",
  );
}

function redirectOrigin(
  location: string | null,
  from: URL,
): string | undefined {
  if (!location) return undefined;
  try {
    return parsePublicHttpsUrl(new URL(location, from)).origin;
  } catch {
    return undefined;
  }
}

function capped(
  body: NonNullable<Awaited<ReturnType<typeof undiciFetch>>["body"]>,
  maxBytes: number,
): ReadableStream<Uint8Array> {
  let received = 0;
  return (body as unknown as ReadableStream<Uint8Array>).pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        received += chunk.byteLength;
        if (received > maxBytes)
          controller.error(new SafeOutboundError("response_too_large"));
        else controller.enqueue(chunk);
      },
    }),
  );
}
