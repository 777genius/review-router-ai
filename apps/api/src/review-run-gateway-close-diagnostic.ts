import { createHash } from "node:crypto";
import * as c from "@agent-teams/account-gateway/contracts";
import { GatewayError } from "@agent-teams/account-gateway/http";
import { classifyFailure } from "@reviewrouter/platform-logger";
import { bestEffortDiagnostic, ownErrorData } from "@reviewrouter/shared";

export type RelayCloseFailurePhase =
  | "reclaim_lookup"
  | "reclaim_source"
  | "reclaim_confirmation"
  | "reclaim_close"
  | "owner_lookup"
  | "termination_owner_lookup"
  | "termination_write"
  | "termination_readback"
  | "allocation_restore"
  | "cleanup_capacity"
  | "cleanup_deadline"
  | "cleanup_preparation"
  | "cleanup_release"
  | "prepare_wait"
  | "recovery"
  | "remote_close"
  | "binding_cleanup";

const sdkCodes = [
  "invalid_input",
  "transport",
  "invalid_response",
  "cancelled",
  "safe_error",
] as const;
const relayCodes = [
  "authorization_denied",
  "close_pending",
  "gateway_unavailable",
  "relay_saturated",
  "reviewer_selector_invalid",
] as const;
const prismaCodes = [
  "P1001",
  "P1002",
  "P1017",
  "P2002",
  "P2003",
  "P2010",
  "P2024",
  "P2028",
  "P2034",
] as const;

function allowed(value: unknown, values: readonly string[]) {
  return typeof value === "string" && values.includes(value)
    ? value
    : undefined;
}

function errorKind(error: unknown) {
  try {
    if (error instanceof GatewayError) return "gateway";
    if (error instanceof TypeError) return "TypeError";
    if (error instanceof RangeError) return "RangeError";
    if (error instanceof Error) return "Error";
  } catch {
    // A hostile prototype must not suppress the whole observation.
  }
  return "other";
}

function digest(parts: readonly (string | null)[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

/** Undefined allocation means authorization-wide; null identifies a legacy
 * session. Correlation is derived only from the trusted local owner. */
export function observeRelayCloseFailure(
  phase: RelayCloseFailurePhase,
  error: unknown,
  authorizationId: string,
  allocationId?: string | null,
): void {
  bestEffortDiagnostic(() => {
    const code = ownErrorData(error, "code");
    const sdkCode = allowed(code, sdkCodes);
    const relayCode = allowed(code, relayCodes);
    const prismaCode = allowed(code, prismaCodes);
    const diagnostic = ownErrorData(error, "diagnostic");
    const diagnosticCode = c.errorCode.safeParse(
      ownErrorData(diagnostic, "code"),
    );
    const effect = c.effectState.safeParse(ownErrorData(error, "effect"));
    const classification = classifyFailure(error);
    const httpStatus = [
      ownErrorData(error, "httpStatus"),
      ownErrorData(error, "statusCode"),
    ].find(
      (value): value is number =>
        typeof value === "number" &&
        Number.isInteger(value) &&
        value >= 400 &&
        value <= 599,
    );
    console.warn("review_run_gateway_close_failure", {
      phase,
      authorizationRef: digest(["rr-relay-authorization/v1", authorizationId]),
      ...(allocationId === undefined
        ? {}
        : {
            sessionRef: digest([
              "rr-relay-session/v1",
              authorizationId,
              allocationId,
            ]),
          }),
      errorKind: errorKind(error),
      ...classification,
      ...(httpStatus === undefined ? {} : { httpStatus }),
      ...(sdkCode === undefined ? {} : { sdkCode }),
      ...(relayCode === undefined ? {} : { relayCode }),
      ...(prismaCode === undefined ? {} : { prismaCode }),
      ...(diagnosticCode.success
        ? { diagnosticCode: diagnosticCode.data }
        : {}),
      ...(effect.success ? { effect: effect.data } : {}),
    });
  });
}
