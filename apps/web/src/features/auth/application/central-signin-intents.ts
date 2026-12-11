import { createHash } from "node:crypto";

export interface CentralSignInIntent {
  readonly callbackUrl: string;
  /** Started without a click (`prompt=none`); its failure stays quiet. */
  readonly silent: boolean;
  readonly deadline: number;
}

/**
 * A callback whose intent expired. It authorizes nothing; it only lets the
 * failure keep the destination and stay quiet for a silent attempt.
 */
export class CentralSignInIntentExpired extends Error {
  constructor(
    readonly callbackUrl: string,
    readonly silent: boolean,
  ) {
    super("central_signin_intent_unavailable");
  }
}

/** Public NextAuth state binds the validated destination to its real CSRF/PKCE login flow. */
export class CentralSignInIntents {
  private readonly pending = new Map<string, CentralSignInIntent>();
  // Bounded like `pending`: the oldest expired intent is forgotten first.
  private readonly expired = new Map<string, CentralSignInIntent>();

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
      if (intent.deadline > now) continue;
      this.pending.delete(key);
      this.expired.set(key, intent);
      const [oldest] = this.expired.keys();
      if (this.expired.size > this.maximum && oldest !== undefined)
        this.expired.delete(oldest);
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

  /** One use. An expired intent throws `CentralSignInIntentExpired`. */
  take(state: string): CentralSignInIntent {
    const key = this.key(state);
    const intent = this.pending.get(key) ?? this.expired.get(key);
    this.pending.delete(key);
    this.expired.delete(key);
    if (intent === undefined)
      throw new Error("central_signin_intent_unavailable");
    if (intent.deadline <= performance.now())
      throw new CentralSignInIntentExpired(intent.callbackUrl, intent.silent);
    return intent;
  }
}
