import assert from "node:assert/strict";
import type { nativeGateway } from "../../apps/api/src/test-support/gateway-paired-fixture";

export type NativePrepare = Awaited<
  ReturnType<typeof nativeGateway>
>["preparations"][number];

export type PersistedNativeBinding = Readonly<{
  executionRef: string;
  operationId: string;
  accountRef: string;
  deadline: string;
}>;

/** Every completed reviewer contributes exactly seven unique fixture turns. */
export function nativeEntryAccountingValid(
  row: {
    outcome: string;
    nativeEntries: number;
    nativeEntriesPerPreparation: readonly number[];
  },
  reviewersPerReview: number,
) {
  const counts = row.nativeEntriesPerPreparation;
  return (
    counts.every(
      (count) => Number.isSafeInteger(count) && count >= 0 && count <= 7,
    ) &&
    row.nativeEntries === counts.reduce((sum, count) => sum + count, 0) &&
    (row.outcome !== "completed" ||
      (counts.length === reviewersPerReview &&
        counts.every((count) => count === 7)))
  );
}

/** Observe ownership, including cleanup after a failed binding attachment.
 * Matching an operation does not grant authority or determine its model effect. */
export function readNativeOwnership(input: {
  pinnedIntents: readonly NativePrepare[];
  persistedBindings: readonly PersistedNativeBinding[];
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
  const persistedRefs = new Set<string>();
  for (const binding of input.persistedBindings) {
    const execution = input.executions.get(binding.executionRef);
    assert.ok(execution, "persisted binding has no Native execution");
    assert.equal(
      binding.operationId,
      execution.intent.operationId,
      "persisted binding operation mismatch",
    );
    assert.deepEqual(
      [binding.accountRef],
      execution.intent.accountRefs,
      "persisted binding account mismatch",
    );
    assert.equal(
      binding.deadline,
      execution.intent.deadline,
      "persisted binding deadline mismatch",
    );
    persistedRefs.add(binding.executionRef);
  }
  const refs = new Set(persistedRefs);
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
    if (!persistedRefs.has(ref)) unattachedPreparations++;
    if (!execution.closed) unclosedPreparations++;
  }
  return { refs, unattachedPreparations, unclosedPreparations };
}
