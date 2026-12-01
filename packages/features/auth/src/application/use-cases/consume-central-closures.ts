import { copyCentralClosure } from "../../domain/central-session";
import {
  CentralClosureFailure,
  centralClosurePageLimit,
  type CentralClosureAuthorityPort,
} from "../ports/central-closure-authority-port";
import type { CentralSessionStorePort } from "../ports/central-session-store-port";

const accountId =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/**
 * Processes one bounded page. A returned cursor follows accepted reports, never
 * merely local commits. After an uncertain response the caller restarts a sweep;
 * exact local fences and remote reports are independently idempotent.
 */
export async function consumeCentralClosures(
  input: { readonly afterAccountId: string; readonly signal: AbortSignal },
  dependencies: {
    readonly authority: CentralClosureAuthorityPort;
    readonly store: Pick<CentralSessionStorePort, "recordClosureFence">;
  },
): Promise<{ readonly reported: number; readonly nextAfterAccountId: string }> {
  const { afterAccountId, signal } = input;
  if (afterAccountId !== "" && !accountId.test(afterAccountId))
    throw new CentralClosureFailure("invalid-evidence");
  const { authority, store } = dependencies;
  const authorityId = authority.authorityId;
  const authorityIncarnation = authority.authorityIncarnation;
  signal.throwIfAborted();
  const page = await authority.listPending(afterAccountId, signal);
  if (page.participants.length > centralClosurePageLimit)
    throw new CentralClosureFailure("invalid-evidence");
  // Validate and snapshot the entire page before its first local mutation.
  const references = page.participants.map((value) =>
    Object.freeze(copyCentralClosure(value)),
  );
  let previous = afterAccountId;
  for (const reference of references) {
    if (
      reference.authorityId !== authorityId ||
      reference.authorityIncarnation !== authorityIncarnation ||
      !accountId.test(reference.accountId) ||
      reference.accountId <= previous
    )
      throw new CentralClosureFailure("invalid-evidence");
    previous = reference.accountId;
  }
  const nextAfterAccountId = page.nextAfterAccountId;
  if (
    nextAfterAccountId !==
    (references.length === centralClosurePageLimit ? previous : "")
  )
    throw new CentralClosureFailure("invalid-evidence");

  for (const reference of references) {
    signal.throwIfAborted();
    // This transaction preserves local ownership/assets and revokes sessions.
    // It does not establish product erasure or choose a retention policy.
    await store.recordClosureFence(reference);
    signal.throwIfAborted();
    await authority.reportRepairRequired(reference, signal);
  }
  return { reported: references.length, nextAfterAccountId };
}
