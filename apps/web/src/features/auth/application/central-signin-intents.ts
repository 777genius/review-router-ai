import { createHash } from "node:crypto";

export interface CentralSignInIntent {
  readonly callbackUrl: string;
  /** Started without a click (`prompt=none`); its failure stays quiet. */
  readonly silent: boolean;
  readonly deadline: number;
}

/** Public NextAuth state binds the validated destination to its real CSRF/PKCE login flow. */
export class CentralSignInIntents {
  private readonly pending = new Map<string, CentralSignInIntent>();

  constructor(
    private readonly maximum: number,
    private readonly maximumAgeSeconds: number,
  ) {}

  private key(state: string): string {
    if (state.length < 16 || state.length > 512)
      throw new Error("central_signin_state_invalid");
    return createHash("sha256").update(state).digest("hex");
  }

  register(state: string, callbackUrl: string, silent = false): void {
    const now = performance.now();
    for (const [key, intent] of this.pending) {
      if (intent.deadline <= now) this.pending.delete(key);
    }
    const key = this.key(state);
    if (this.pending.has(key) || this.pending.size >= this.maximum)
      throw new Error("central_signin_capacity_unavailable");
    this.pending.set(key, {
      callbackUrl,
      silent,
      deadline: now + this.maximumAgeSeconds * 1_000,
    });
  }

  take(state: string): CentralSignInIntent {
    const key = this.key(state);
    const intent = this.pending.get(key);
    this.pending.delete(key);
    if (intent === undefined || intent.deadline <= performance.now())
      throw new Error("central_signin_intent_unavailable");
    return intent;
  }
}
