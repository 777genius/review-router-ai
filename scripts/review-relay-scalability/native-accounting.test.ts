import { describe, expect, it } from "vitest";
import { readNativeOwnership, type NativePrepare } from "./native-accounting";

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
    persistedRefs: new Set<string>(),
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
    input.persistedRefs.add("native-0");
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
});
