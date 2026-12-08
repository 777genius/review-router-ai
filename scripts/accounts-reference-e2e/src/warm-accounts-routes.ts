import { setTimeout as delay } from "node:timers/promises";
import { LOOPBACK_HOSTNAMES } from "./contracts.ts";

const ROUTE_WARMUP_TIMEOUT_MS = 120_000;
const SERVER_RECOVERY_TIMEOUT_MS = 30_000;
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
  const checks: string[] = [];
  for (const route of ["access", "limits"] as const) {
    await warmRoute(origin, route);
    checks.push(`accounts-${route}-route-warmed`);
  }
  return checks;
}

async function warmRoute(
  origin: URL,
  route: "access" | "limits",
): Promise<void> {
  const url = new URL(`/api/dashboard/accounts/${route}`, origin);
  let lastError: unknown;
  for (let attempt = 0; attempt < ROUTE_WARMUP_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(url, {
        redirect: "error",
        signal: AbortSignal.timeout(ROUTE_WARMUP_TIMEOUT_MS),
      });
      const result: unknown = await response.json();
      if (
        response.status !== 200 ||
        JSON.stringify(result) !== '{"status":"invalid"}'
      )
        throw new Error(`accounts_reference_e2e_${route}_route_warmup_failed`);
      return;
    } catch (error) {
      if (!isTransientLoopbackDisconnect(error)) throw error;
      lastError = error;
      if (attempt + 1 < ROUTE_WARMUP_ATTEMPTS)
        await waitForNextHealth(origin);
    }
  }
  throw new Error(
    `accounts_reference_e2e_${route}_route_warmup_retries_exhausted`,
    { cause: lastError },
  );
}

async function waitForNextHealth(origin: URL): Promise<void> {
  const healthUrl = new URL("/api/health", origin);
  const deadline = Date.now() + SERVER_RECOVERY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const healthy = await fetch(healthUrl, {
      signal: AbortSignal.timeout(1_500),
    }).then(
      (response) => response.ok,
      () => false,
    );
    if (healthy) return;
    await delay(250);
  }
  throw new Error("accounts_reference_e2e_next_restart_recovery_timeout");
}

function isTransientLoopbackDisconnect(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current != null; depth += 1) {
    if (typeof current !== "object") return false;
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
      (current instanceof TypeError && message === "fetch failed")
    )
      return true;
    current = candidate.cause;
  }
  return false;
}
