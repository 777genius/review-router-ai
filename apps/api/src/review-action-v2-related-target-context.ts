import { canonicalJson } from "@reviewrouter/features-review-run-control";
import {
  parseRelatedTargetContextV1 as parse,
  relatedTargetContextHashV1 as hash,
  verifyRelatedTargetContextLive as verify,
} from "@reviewrouter/features-review-publishing/v2/composition";
export type { RelatedTargetContextV1 } from "@reviewrouter/features-review-publishing/v2/composition";
export const parseRelatedTargetContextV1 = (value: string) =>
  parse(value, canonicalJson);
export const relatedTargetContextHashV1 = (value: string) =>
  hash(value, canonicalJson);
export const verifyRelatedTargetContextLive = (
  input: Parameters<typeof verify>[0],
) => verify(input, canonicalJson);
