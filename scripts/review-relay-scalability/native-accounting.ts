import assert from "node:assert/strict";
import type { nativeGateway } from "../../apps/api/src/test-support/gateway-paired-fixture";

export type NativePrepare = Awaited<
  ReturnType<typeof nativeGateway>
>["preparations"][number];

/** Observe ownership, including cleanup after a failed binding attachment.
 * Matching an operation does not grant authority or determine its model effect. */
export function readNativeOwnership(input: {
  pinnedIntents: readonly NativePrepare[];
  persistedRefs: ReadonlySet<string>;
  executions: ReadonlyMap<string, { intent: NativePrepare; closed: boolean }>;
  accountOwner: (accountRef: string) => string | undefined;
  workspaceOwnerRef: string;
  claimedRefs: Set<string>;
}) {
  const pins = new Map(
    input.pinnedIntents.map((pin) => [pin.operationId, pin]),
  );
  assert.equal(
    pins.size,
    input.pinnedIntents.length,
    "duplicate pinned operation",
  );
  const refs = new Set(input.persistedRefs);
  for (const [ref, execution] of input.executions) {
    if (pins.has(execution.intent.operationId)) refs.add(ref);
  }
  const seenOperations = new Set<string>();
  let unattachedPreparations = 0;
  let unclosedPreparations = 0;
  for (const ref of refs) {
    const execution = input.executions.get(ref);
    assert.ok(execution, "persisted binding has no Native execution");
    const pin = pins.get(execution.intent.operationId);
    assert.ok(pin, "Native execution has no frozen operation pin");
    assert.deepEqual(
      execution.intent,
      pin,
      "Native Prepare escaped its frozen pin",
    );
    assert.ok(
      !seenOperations.has(pin.operationId),
      "duplicate Native operation",
    );
    assert.ok(
      !input.claimedRefs.has(ref),
      "Native execution belongs to two originals",
    );
    for (const accountRef of pin.accountRefs)
      assert.equal(
        input.accountOwner(accountRef),
        input.workspaceOwnerRef,
        "Native preparation escaped its workspace",
      );
    seenOperations.add(pin.operationId);
    input.claimedRefs.add(ref);
    if (!input.persistedRefs.has(ref)) unattachedPreparations++;
    if (!execution.closed) unclosedPreparations++;
  }
  return { refs, unattachedPreparations, unclosedPreparations };
}
