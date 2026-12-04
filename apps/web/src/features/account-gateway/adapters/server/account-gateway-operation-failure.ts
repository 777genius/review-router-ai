import { GatewayError } from "@agent-teams/account-gateway/http";
import { ProviderAccountError } from "@reviewrouter/features-provider-accounts";
import { z } from "zod";
import type { AccountsResult } from "../../application/account-views";

export class Denied extends Error {}
export function safeFailure(error: unknown): AccountsResult<never> {
  if (error instanceof Denied) return { status: "denied" };
  if (error instanceof z.ZodError) return { status: "invalid" };
  if (error instanceof ProviderAccountError)
    return {
      status:
        error.code === "revision_conflict"
          ? "conflict"
          : error.code === "invalid_input"
            ? "invalid"
            : "denied",
    };
  if (error instanceof GatewayError && error.diagnostic?.code === "conflict")
    return { status: "conflict" };
  // Neither SDK diagnostics nor exception messages cross our server boundary.
  return { status: "unavailable" };
}
