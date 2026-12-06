import { describe, expect, it } from "vitest";
import {
  nativeEntryAccountingValid,
  readNativeOwnership,
  type NativePrepare,
  type PersistedNativeBinding,
} from "./native-accounting";

function pin(id: string): NativePrepare {
  return {
    operationId: `operation-${id}`,
    invocationRef: `invocation-${id}`,
    attemptRef: `attempt-${id}`,
    accountRefs: [`account-${id}`],
    subjectRef: "subject-workspace-a",
    policyRevision: 1,
    bindingRevision: 1,
    profileId: "profile-a",
    limits: {
      requests: 8,
      concurrency: 1,
      requestBytes: 1024,
      outputBytes: 1024,
      tokens: 1024,
    },
    deadline: "2026-12-03T23:00:00.000Z",
  };
}
function fixture(pins: NativePrepare[] = [pin("one")]) {
  return {
    pinnedIntents: pins,
    persistedBindings: [] as PersistedNativeBinding[],
    executions: new Map(
      pins.map((intent, i) => [`native-${i}`, { intent, closed: true }]),
    ),
    accountOwner: () => "workspace-a",
    workspaceOwnerRef: "workspace-a",
    claimedRefs: new Set<string>(),
  };
}

describe("Native original-work ownership", () => {
  it.each([[pin("v3")], [pin("v4-a"), pin("v4-b")]])(
    "accounts for compensated preparations without persisted bindings",
    (...pins) => {
      const input = fixture(pins);
      const result = readNativeOwnership(input);
      expect(result.refs.size).toBe(pins.length);
      expect(result.unattachedPreparations).toBe(pins.length);
      expect(result.unclosedPreparations).toBe(0);
    },
  );

  it.each(["accountRefs", "attemptRef", "deadline"] as const)(
    "rejects a changed %s even with the same operation ID",
    (field) => {
      const input = fixture();
      const intent = {
        ...input.pinnedIntents[0]!,
        [field]: field === "accountRefs" ? ["foreign-account"] : "changed",
      };
      input.executions.set("native-0", { intent, closed: true });
      expect(() => readNativeOwnership(input)).toThrow("frozen pin");
    },
  );

  it("verifies persisted bindings and account ownership before any model request", () => {
    const input = fixture();
    input.persistedBindings.push({
      executionRef: "native-0",
      operationId: input.pinnedIntents[0]!.operationId,
      accountRef: input.pinnedIntents[0]!.accountRefs[0]!,
      deadline: input.pinnedIntents[0]!.deadline,
    });
    input.accountOwner = () => "foreign-workspace";
    expect(() => readNativeOwnership(input)).toThrow("escaped its workspace");
    input.accountOwner = () => "workspace-a";
    input.executions.get("native-0")!.closed = false;
    expect(readNativeOwnership(input)).toMatchObject({
      unattachedPreparations: 0,
      unclosedPreparations: 1,
    });
  });

  it("rejects ambiguous operations and ownership shared between originals", () => {
    expect(() =>
      readNativeOwnership(fixture([pin("same"), pin("same")])),
    ).toThrow("duplicate pinned operation");
    const input = fixture();
    input.executions.set("second-ref", input.executions.get("native-0")!);
    expect(() => readNativeOwnership(input)).toThrow(
      "duplicate Native operation",
    );
    const claimed = fixture();
    claimed.claimedRefs.add("native-0");
    expect(() => readNativeOwnership(claimed)).toThrow(
      "belongs to two originals",
    );
  });

  it("keeps a foreign operation unmatched", () => {
    const input = fixture();
    input.executions.clear();
    input.executions.set("foreign", { intent: pin("foreign"), closed: true });
    expect(readNativeOwnership(input).refs.size).toBe(0);
    expect(input.claimedRefs.size).toBe(0);
  });

  it("rejects swapped persisted refs even when both operations belong to the same original", () => {
    const input = fixture([pin("a"), pin("b")]);
    input.persistedBindings = input.pinnedIntents.map((intent, index) => ({
      executionRef: `native-${1 - index}`,
      operationId: intent.operationId,
      accountRef: intent.accountRefs[0]!,
      deadline: intent.deadline,
    }));
    expect(() => readNativeOwnership(input)).toThrow(
      "binding operation mismatch",
    );
  });

  it.each(["accountRef", "deadline"] as const)(
    "rejects a persisted binding with a changed %s",
    (field) => {
      const input = fixture();
      const intent = input.pinnedIntents[0]!;
      input.persistedBindings.push({
        executionRef: "native-0",
        operationId: intent.operationId,
        accountRef: intent.accountRefs[0]!,
        deadline: intent.deadline,
        [field]: "changed",
      });
      expect(() => readNativeOwnership(input)).toThrow(
        `binding ${field === "accountRef" ? "account" : "deadline"} mismatch`,
      );
    },
  );

  it("qualifies exact reviewer counts before a report can become a baseline", () => {
    const row = (counts: number[], outcome = "completed") => ({
      outcome,
      nativeEntries: counts.reduce((sum, count) => sum + count, 0),
      nativeEntriesPerPreparation: counts,
    });
    expect(nativeEntryAccountingValid(row([7]), 1)).toBe(true);
    expect(nativeEntryAccountingValid(row([6]), 1)).toBe(false);
    expect(nativeEntryAccountingValid(row([7, 7]), 2)).toBe(true);
    expect(nativeEntryAccountingValid(row([8, 6]), 2)).toBe(false);
    expect(nativeEntryAccountingValid(row([14]), 2)).toBe(false);
    expect(nativeEntryAccountingValid(row([7]), 2)).toBe(false);
    expect(nativeEntryAccountingValid(row([1, 0], "unknown"), 2)).toBe(true);
    expect(
      nativeEntryAccountingValid({ ...row([7]), nativeEntries: 6 }, 1),
    ).toBe(false);
  });
});
