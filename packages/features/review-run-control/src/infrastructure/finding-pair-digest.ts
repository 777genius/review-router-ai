import { createHash } from "node:crypto";
import {
  assertFindingPairSourceBindingsWithDigest,
  findingPairCommitmentPreimage,
  findingPairFindingPreimage,
  findingPairTargetPreimage,
  type PairBindingFactsV1,
} from "../domain/review-finding-pair-commitment";

const sha256 = (value: string): string =>
  createHash("sha256").update(value, "utf8").digest("hex");

export function findingPairFindingHash(value: unknown): string {
  return sha256(findingPairFindingPreimage(value));
}
export function findingPairTargetHash(value: unknown): string {
  return sha256(findingPairTargetPreimage(value));
}
export function findingPairCommitmentHash(value: unknown): string {
  return sha256(findingPairCommitmentPreimage(value));
}
export function assertFindingPairSourceBindings(
  value: unknown,
  facts: PairBindingFactsV1,
) {
  return assertFindingPairSourceBindingsWithDigest(value, facts, sha256);
}
