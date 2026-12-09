import { setTimeout as delay } from "node:timers/promises";
import { LOOPBACK_HOSTNAMES } from "./contracts.ts";

const ROUTE_WARMUP_TIMEOUT_MS = 120_000;
export const SERVER_RECOVERY_TIMEOUT_MS = 30_000;
const ROUTE_WARMUP_ATTEMPTS = 3;

/** Compile fixture routes without reading accounts or changing their state. */
export async function warmAccountsRoutes(
  appUrl: string | undefined,
): Promise<readonly string[]> {
  if (!appUrl)
    throw new Error("accounts_reference_e2e_route_warmup_app_url_missing");
  const origin = new URL(appUrl);
  if (
    origin.protocol !== "http:" ||
    !LOOPBACK_HOSTNAMES.has(origin.hostname) ||
    origin.username ||
    origin.password
  )
    throw new Error("accounts_reference_e2e_route_warmup_requires_loopback");

  // Preserve the original single 120s budget across both routes, retries and
  // health polling; retries must not multiply the overall E2E wait.
  const deadline = Date.now() + ROUTE_WARMUP_TIMEOUT_MS;
  const checks: string[] = [];
  for (const route of ["access", "limits"] as const) {
    await warmRoute(origin, route, deadline);
    checks.push("accounts-" + route + "-route-warmed");
  }
  return checks;
}

async function warmRoute(
  origin: URL,
  route: "access" | "limits",
  deadline: number,
): Promise<void> {
  const url = new URL("/api/dashboard/accounts/" + route, origin);
  let lastError: unknown;
  for (let attempt = 0; attempt < ROUTE_WARMUP_ATTEMPTS; attempt += 1) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0)
      throw new Error("accounts_reference_e2e_route_warmup_deadline_exceeded");
    try {
      const response = await fetch(url, {
        redirect: "error",
        signal: AbortSignal.timeout(remainingMs),
      });
      const result: unknown = await response.json();
      if (Date.now() >= deadline)
        throw new Error(
          "accounts_reference_e2e_route_warmup_deadline_exceeded",
        );
      if (
        response.status !== 200 ||
        JSON.stringify(result) !== '{"status":"invalid"}'
      )
        throw new Error(
          "accounts_reference_e2e_" + route + "_route_warmup_failed",
        );
      return;
    } catch (error) {
      if (!isTransientLoopbackDisconnect(error)) throw error;
      lastError = error;
      if (attempt + 1 < ROUTE_WARMUP_ATTEMPTS)
        await waitForNextHealth(origin, deadline);
    }
  }
  throw new Error(
    "accounts_reference_e2e_" + route + "_route_warmup_retries_exhausted",
    { cause: lastError },
  );
}

async function waitForNextHealth(origin: URL, deadline: number): Promise<void> {
  const healthUrl = new URL("/api/health", origin);
  const recoveryDeadline = Math.min(
    deadline,
    Date.now() + SERVER_RECOVERY_TIMEOUT_MS,
  );
  while (Date.now() < recoveryDeadline) {
    const remainingMs = deadline - Date.now();
    const recoveryRemainingMs = recoveryDeadline - Date.now();
    if (remainingMs <= 0 || recoveryRemainingMs <= 0) break;
    const healthy = await fetch(healthUrl, {
      redirect: "error",
      signal: AbortSignal.timeout(
        Math.min(1_500, remainingMs, recoveryRemainingMs),
      ),
    }).then(
      (response) => response.ok,
      () => false,
    );
    if (healthy && Date.now() < recoveryDeadline && Date.now() < deadline)
      return;
    if (Date.now() >= deadline || Date.now() >= recoveryDeadline) break;
    await delay(
      Math.min(250, deadline - Date.now(), recoveryDeadline - Date.now()),
    );
  }
  if (Date.now() >= deadline)
    throw new Error("accounts_reference_e2e_route_warmup_deadline_exceeded");
  throw new Error("accounts_reference_e2e_next_restart_recovery_timeout");
}

/** Shared by read-only Node fetch warmup and Playwright navigation recovery. */
export function isTransientLoopbackDisconnect(error: unknown): boolean {
  let current: unknown = error;
  let plainFetchTypeError = false;
  for (
    let depth = 0;
    depth < 5 && current !== null && current !== undefined;
    depth += 1
  ) {
    // A nested socket cause may qualify a fetch TypeError, not an application error.
    if (depth > 0 && !(error instanceof TypeError)) break;
    if (typeof current !== "object") break;
    const candidate = current as {
      readonly cause?: unknown;
      readonly code?: unknown;
      readonly message?: unknown;
    };
    const message =
      typeof candidate.message === "string"
        ? candidate.message
        : String(current);
    if (
      candidate.code === "ECONNRESET" ||
      candidate.code === "ECONNREFUSED" ||
      candidate.code === "EPIPE" ||
      candidate.code === "UND_ERR_SOCKET" ||
      message.includes("ECONNRESET") ||
      message.includes("ECONNREFUSED") ||
      message.includes("EPIPE") ||
      message.includes("UND_ERR_SOCKET") ||
      message.includes("net::ERR_CONNECTION_REFUSED") ||
      message.includes("net::ERR_CONNECTION_RESET") ||
      message.includes("net::ERR_CONNECTION_CLOSED") ||
      message.includes("net::ERR_EMPTY_RESPONSE")
    )
      return true;

    // A cause-free TypeError only qualifies when it still names a known
    // socket disconnect. Generic "fetch failed" can also mean DNS, TLS or
    // application/network policy failures and must not trigger a retry.
    const normalizedMessage = message.toLowerCase();
    if (
      current instanceof TypeError &&
      candidate.cause === undefined &&
      (normalizedMessage.includes("econnreset") ||
        normalizedMessage.includes("econnrefused") ||
        normalizedMessage.includes("epipe") ||
        normalizedMessage.includes("und_err_socket") ||
        normalizedMessage.includes("net::err_connection_refused") ||
        normalizedMessage.includes("net::err_connection_reset") ||
        normalizedMessage.includes("net::err_connection_closed") ||
        normalizedMessage.includes("net::err_empty_response"))
    )
      plainFetchTypeError = true;
    current = candidate.cause;
  }
  return plainFetchTypeError;
}
