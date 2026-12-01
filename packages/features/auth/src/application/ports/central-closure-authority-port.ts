import type { CentralClosureReference } from "../../domain/central-session";

export const centralClosurePageLimit = 16;

export interface CentralClosurePage {
  readonly participants: readonly CentralClosureReference[];
  readonly nextAfterAccountId: string;
}

export class CentralClosureFailure extends Error {
  constructor(readonly reason: "unavailable" | "denied" | "invalid-evidence") {
    super(reason);
    this.name = "CentralClosureFailure";
  }
}

/** Bound by composition to one authority incarnation and terminal consumer. */
export interface CentralClosureAuthorityPort {
  readonly authorityId: string;
  readonly authorityIncarnation: string;
  listPending(
    afterAccountId: string,
    signal: AbortSignal,
  ): Promise<CentralClosurePage>;
  /** Confirms only the exact repair-required report or its identical replay. */
  reportRepairRequired(
    reference: CentralClosureReference,
    signal: AbortSignal,
  ): Promise<void>;
}
