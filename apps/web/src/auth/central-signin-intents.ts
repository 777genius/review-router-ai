import { createHash } from "node:crypto";
import type { CentralLoginChoice } from "@reviewrouter/features-auth/central-session";

export interface CentralSignInIntent {
  readonly choice: CentralLoginChoice;
  readonly callbackUrl: string;
  readonly deadline: number;
  readonly adoption?: {
    readonly intentDigest: string;
    readonly browserDigest: string;
  };
}

/** Public NextAuth state binds this choice to its real CSRF/PKCE login flow. */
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

  register(
    state: string,
    choice: CentralLoginChoice,
    callbackUrl: string,
    adoption?: CentralSignInIntent["adoption"],
  ): void {
    if ((choice === "adopt-existing") !== (adoption !== undefined))
      throw new Error("central_signin_adoption_invalid");
    const now = performance.now();
    for (const [key, intent] of this.pending) {
      if (intent.deadline <= now) this.pending.delete(key);
    }
    const key = this.key(state);
    if (this.pending.has(key) || this.pending.size >= this.maximum)
      throw new Error("central_signin_capacity_unavailable");
    this.pending.set(key, {
      choice,
      callbackUrl,
      deadline: now + this.maximumAgeSeconds * 1_000,
      ...(adoption === undefined
        ? {}
        : { adoption: Object.freeze({ ...adoption }) }),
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
