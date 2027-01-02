import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  findingPairPlanContract,
  findingPairPlanDescriptorDigest,
  parseFindingPairCapabilityV1,
} from "@reviewrouter/shared";
import {
  canonicalObjectJson,
  canonicalReviewAssignmentManifestHashPreimage,
  canonicalReviewAssignmentManifestJson,
  validateReviewAssignmentManifest,
} from "../domain/review-execution";
import golden from "./fixtures/finding-pair-manifest-v3.golden.json";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const parsed = () =>
  JSON.parse(JSON.stringify(golden.manifest)) as typeof golden.manifest;
describe("finding pair manifest v3", () => {
  it("matches the shared descriptor and cross-repository golden", () => {
    expect(
      `sha256:${sha256(canonicalObjectJson(findingPairPlanContract))}`,
    ).toBe(findingPairPlanDescriptorDigest);
    expect(
      sha256(
        canonicalObjectJson(parseFindingPairCapabilityV1(golden.capability)),
      ),
    ).toBe(golden.capabilityHash);
    const value = validateReviewAssignmentManifest(
      parsed(),
      golden.knownWorkSlotIds,
    );
    const canonical = canonicalReviewAssignmentManifestJson(value);
    expect(canonical).toBe(golden.canonicalJson);
    expect(
      sha256(canonicalReviewAssignmentManifestHashPreimage(canonical)),
    ).toBe(golden.manifestHash);
  });
  it("keeps historical v1/v2 preimage bytes unchanged", () => {
    const one = '{"manifestVersion":1}';
    const two = '{"manifestVersion":2}';
    expect(canonicalReviewAssignmentManifestHashPreimage(one)).toBe(
      `rr.review-assignment-manifest.v1\0${one}`,
    );
    expect(canonicalReviewAssignmentManifestHashPreimage(two)).toBe(
      `rr.review-assignment-manifest.v2\0${two}`,
    );
    expect(
      canonicalReviewAssignmentManifestHashPreimage("historical invalid bytes"),
    ).toBe("rr.review-assignment-manifest.v1\0historical invalid bytes");
  });
  it("rejects missing lifecycle authority, malformed capability and unsupported versions", () => {
    const noLifecycle = parsed();
    Reflect.deleteProperty(noLifecycle, "lifecyclePlan");
    const malformed = { ...golden.capability, attemptBudget: 2 };
    const badVersion = { ...parsed(), manifestVersion: 4 };
    expect(() =>
      validateReviewAssignmentManifest(noLifecycle, golden.knownWorkSlotIds),
    ).toThrow();
    expect(() => parseFindingPairCapabilityV1(malformed)).toThrow();
    expect(() =>
      validateReviewAssignmentManifest(badVersion, golden.knownWorkSlotIds),
    ).toThrow();
  });
  it("rejects invented or changed witnesses, mismatched inventory, state, ownership and extra fields", () => {
    const corruptions: ((m: ReturnType<typeof parsed>) => void)[] = [
      (m) => {
        m.pairPlan.targets[0]!.parentId = "different";
      },
      (m) => {
        m.pairPlan.inventoryHash = "a".repeat(64);
      },
      (m) => {
        m.pairPlan.liveLifecycleStateHash = "b".repeat(64);
      },
      (m) => {
        m.pairPlan.assignment.workSlotId = "slot-lifecycle";
      },
      (m) => {
        m.pairPlan.assignment.targetIds[0] = "unknown";
      },
      (m) => {
        m.pairPlan.targets.push(m.pairPlan.targets[0]!);
        m.pairPlan.assignment.targetIds.push(
          m.pairPlan.assignment.targetIds[0]!,
        );
      },
      (m) => {
        m.assignments
          .find((entry) => entry.workSlotId === "slot-pair")!
          .paths.push("src/a.ts");
      },
      (m) => {
        Reflect.set(m.pairPlan, "extra", true);
      },
      (m) => {
        m.pairPlan.descriptorDigest = `sha256:${"f".repeat(64)}`;
      },
    ];
    for (const corrupt of corruptions) {
      const m = parsed();
      corrupt(m);
      expect(() =>
        validateReviewAssignmentManifest(m, golden.knownWorkSlotIds),
      ).toThrow();
    }
  });
  it("retains immutable copies of the validated pair witnesses", () => {
    const candidate = parsed();
    const result = validateReviewAssignmentManifest(
      candidate,
      golden.knownWorkSlotIds,
    );
    candidate.pairPlan.targets[0]!.parentId = "mutated";
    expect(result.pairPlan?.targets[0]?.parentId).toBe("parent-1");
  });
});
