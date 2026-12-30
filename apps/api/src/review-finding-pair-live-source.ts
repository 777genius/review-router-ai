import { canonicalJson } from "@reviewrouter/features-review-run-control";
import { readVerifiedFindingPairLiveSource as shared } from "@reviewrouter/features-review-publishing/v2/composition";
/** SCM state is transient and must be rechecked before effect. */
export function readVerifiedFindingPairLiveSource(
  input: Parameters<typeof shared>[0],
) {
  return shared(input, canonicalJson);
}
