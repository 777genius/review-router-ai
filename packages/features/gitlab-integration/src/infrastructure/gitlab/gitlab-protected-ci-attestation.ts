import { isDeepStrictEqual } from "node:util";
import { parseAllDocuments, parseDocument } from "yaml";
import { renderGitLabProtectedReviewCiConfig } from "../../domain/gitlab-protected-review-config";
import { mergeGitLabProtectedReviewCi } from "./gitlab-protected-ci-merge";

/**
 * Compare the project's root job and GitLab's merged job with the pinned
 * template. The caller must separately prove the protected ref, immutable
 * revision, pipeline variable policy, image provenance and credential scope.
 * `mergedYaml` must come from GitLab CI lint for `rootContent` at that ref.
 */
export function attestGitLabProtectedReviewJob(input: {
  readonly rootContent: string;
  readonly mergedYaml: string;
  readonly runtimeImage: string;
}): void {
  if (
    Buffer.byteLength(input.rootContent) > 2_000_000 ||
    Buffer.byteLength(input.mergedYaml) > 2_000_000
  )
    throw new Error("gitlab_protected_ci_attestation_invalid");
  try {
    const mergedRoot = mergeGitLabProtectedReviewCi({
      existingContent: input.rootContent,
      runtimeImage: input.runtimeImage,
    });
    if (mergedRoot.changed) throw new Error();
    const actualDocument = parseDocument(input.mergedYaml, {
      version: "1.1",
      uniqueKeys: true,
    });
    if (actualDocument.errors.length) throw new Error();
    const actual = actualDocument.toJS({ maxAliasCount: 100 }) as Record<
      string,
      unknown
    >;
    const desired = parseAllDocuments(
      renderGitLabProtectedReviewCiConfig({ runtimeImage: input.runtimeImage }),
      { version: "1.1" },
    );
    const expected = desired[1]!.toJS() as Record<string, unknown>;
    if (
      !actual ||
      typeof actual !== "object" ||
      Array.isArray(actual) ||
      Object.hasOwn(actual, "reviewrouter:review") ||
      !isDeepStrictEqual(
        actual["reviewrouter:protected-review"],
        interpolateDefaultInputs(expected["reviewrouter:protected-review"]),
      )
    )
      throw new Error();
  } catch {
    throw new Error("gitlab_protected_ci_attestation_invalid");
  }
}

function interpolateDefaultInputs(value: unknown): unknown {
  if (typeof value === "string")
    return value.replace(
      /\$\[\[ inputs\.(?:reviewrouter_mr_iid|reviewrouter_head_sha|reviewrouter_request_id) \]\]/gu,
      "",
    );
  if (Array.isArray(value)) return value.map(interpolateDefaultInputs);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        interpolateDefaultInputs(item),
      ]),
    );
  return value;
}
