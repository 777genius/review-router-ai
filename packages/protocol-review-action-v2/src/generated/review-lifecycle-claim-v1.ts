// Generated from shared/src/review-lifecycle-claim-v1.ts. Do not edit.
/** Canonical extraction shared by SCM inventory and the review engine.
 * This parses text only; provenance and authorization are checked separately. */
export type ReviewLifecycleClaimV1 = Readonly<{
  title: string;
  message: string;
  diffHunk: string | null;
}>;

const inline =
  /<!--\s*(?:review-router|ai-robot-review)-inline:([a-f0-9]{16})\s*-->/gi;
const reservedComment =
  /<!--(?:(?!-->)[\s\S])*(?:review-router-finding:|reviewrouter:finding:v2:)(?:(?!-->)[\s\S])*-->/gi;
const unclosedReservedComment =
  /<!--(?:(?!-->)[\s\S])*(?:review-router-finding:|reviewrouter:finding:v2:)[\s\S]*$/gi;
const reservedToken =
  /(?:review-router-finding:|reviewrouter:finding:v2:)[^\s<]*/gi;

function stripMarkers(value: string): string {
  return value
    .replace(inline, "")
    .replace(reservedComment, "")
    .replace(unclosedReservedComment, "")
    .replace(reservedToken, "")
    .replace(/<!--\s*-->/g, "")
    .trim();
}

/** Exact retained body used by inventory's detail/trust gate. */
export function cleanReviewLifecycleCommentV1(body: string): string {
  if (typeof body !== "string")
    throw new Error("review_lifecycle_claim_invalid");
  return stripMarkers(body)
    .replace(/<sub><!--\s*review-router-skip-help\s*-->[\s\S]*?<\/sub>/gi, "")
    .replace(/<sub>\s*Models?:[\s\S]*?<\/sub>/gi, "")
    .replace(/\*\*Provider:\*\*[\s\S]*?(?:\n\n|$)/gi, "")
    .trim();
}

/** GitHub passes its SCM diffHunk; GitLab must pass null. */
export function extractReviewLifecycleClaimV1(
  body: string,
  diffHunk: string | null,
): ReviewLifecycleClaimV1 {
  if (!(diffHunk === null || typeof diffHunk === "string"))
    throw new Error("review_lifecycle_claim_invalid");
  const clean = cleanReviewLifecycleCommentV1(body);
  // Inventory's title helper applies the marker cleanup a second time.
  const titleSource = stripMarkers(clean);
  const titleText =
    titleSource.match(/\*\*(.+?)\*\*/)?.[1] ?? titleSource.split("\n")[0] ?? "";
  const parsed = titleText
    .replace(/^[^\w`]*\s*(critical|major|minor)\s*-\s*/i, "")
    .replace(/^[^\w`]*\s*/, "")
    .trim();
  const title = parsed || "Previous ReviewRouter finding";
  return Object.freeze({ title, message: clean || title, diffHunk });
}

/** Exact severity extraction used by both SCM inventory consumers. */
export function extractReviewLifecycleSeverityV1(
  body: string,
): "critical" | "major" | "minor" | "unknown" {
  if (typeof body !== "string")
    throw new Error("review_lifecycle_claim_invalid");
  const text = stripMarkers(body);
  const match =
    text.match(/\*\*(?:[^\w*`]*\s*)?(critical|major|minor)\s*-/i) ||
    text.match(/^_(?:[^\w_]*\s*)?(critical|major|minor)_/i);
  return (
    (match?.[1]?.toLowerCase() as "critical" | "major" | "minor" | undefined) ??
    "unknown"
  );
}
