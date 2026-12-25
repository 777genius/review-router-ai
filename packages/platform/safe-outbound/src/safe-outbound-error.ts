export type SafeOutboundErrorCode =
  | "url_invalid"
  | "address_blocked"
  /** Raised while connecting: no byte of the request left this process. */
  | "connect_failed"
  | "tls_invalid"
  | "redirect_refused"
  | "response_too_large";

/** Messages never carry response bodies or resolved addresses. */
export class SafeOutboundError extends Error {
  constructor(
    readonly code: SafeOutboundErrorCode,
    /** Origin of a refused redirect, only when it is itself a valid public URL. */
    readonly redirectOrigin?: string,
  ) {
    super(`safe_outbound_${code}`);
    this.name = "SafeOutboundError";
  }

  get raisedBeforeRequestSent(): boolean {
    return (
      this.code === "url_invalid" ||
      this.code === "address_blocked" ||
      this.code === "connect_failed" ||
      this.code === "tls_invalid"
    );
  }
}

export function findSafeOutboundError(
  error: unknown,
): SafeOutboundError | undefined {
  let current = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    if (current instanceof SafeOutboundError) return current;
    current = current.cause;
  }
  return undefined;
}
