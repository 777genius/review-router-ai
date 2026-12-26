import { isDeepStrictEqual } from "node:util";
import { parseAllDocuments, parseDocument } from "yaml";
import {
  gitLabProtectedReviewEnvironment,
  renderGitLabProtectedReviewCiConfig,
} from "../../domain/gitlab-protected-review-config";
import { mergeGitLabProtectedReviewCi } from "./gitlab-protected-ci-merge";

/**
 * Compare the project's root job and GitLab's merged job with the pinned
 * template. The caller must separately prove the protected ref, immutable
 * revision, pipeline variable policy, image provenance and credential scope.
 * `mergedYaml` must come from GitLab CI lint for `rootContent` at that ref.
 * Includes are not admitted: the root commit does not bind the contents of
 * remote, project, component or nested includes resolved when a pipeline runs.
 */
export function attestGitLabProtectedReviewJob(input: {
  readonly rootContent: string;
  readonly mergedYaml: string;
  readonly runtimeImage: string;
  readonly runnerTag?: string | undefined;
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
      runnerTag: input.runnerTag,
    });
    if (mergedRoot.changed) throw new Error();
    const rootDocuments = parseAllDocuments(input.rootContent, {
      version: "1.1",
      uniqueKeys: true,
    });
    const root = rootDocuments.at(-1)?.toJS({ maxAliasCount: 100 });
    if (
      rootDocuments.some((document) => document.errors.length) ||
      !root ||
      typeof root !== "object" ||
      Array.isArray(root) ||
      hasUnsupportedPipelineEntries(root as Record<string, unknown>)
    )
      throw new Error();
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
      renderGitLabProtectedReviewCiConfig({
        runtimeImage: input.runtimeImage,
        runnerTag: input.runnerTag,
      }),
      { version: "1.1" },
    );
    const expected = desired[1]!.toJS() as Record<string, unknown>;
    if (
      !actual ||
      typeof actual !== "object" ||
      Array.isArray(actual) ||
      hasUnsupportedPipelineEntries(actual) ||
      Object.hasOwn(actual, "reviewrouter:review") ||
      hasAmbiguousCredentialEnvironment(actual) ||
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

/** CI lint's default-input result does not prove which jobs an API pipeline
 * will schedule. Accept only inert global entries and hidden templates, plus
 * the exact managed job; all other configurations need explicit repair. */
function hasUnsupportedPipelineEntries(
  pipeline: Record<string, unknown>,
): boolean {
  const allowedGlobals = new Set(["stages", "variables"]);
  return Object.keys(pipeline).some(
    (key) =>
      key !== "reviewrouter:protected-review" &&
      !key.startsWith(".") &&
      !allowedGlobals.has(key),
  );
}

/** Every other effective environment must be a different literal name. */
function hasAmbiguousCredentialEnvironment(
  pipeline: Record<string, unknown>,
): boolean {
  return Object.entries(pipeline).some(([key, value]) => {
    if (
      key === "reviewrouter:protected-review" ||
      !value ||
      typeof value !== "object" ||
      Array.isArray(value)
    )
      return false;
    const job = value as Record<string, unknown>;
    if (!Object.hasOwn(job, "environment") || job.environment === null)
      return false;
    const environment = job.environment;
    const name =
      typeof environment === "string"
        ? environment
        : environment &&
            typeof environment === "object" &&
            !Array.isArray(environment)
          ? (environment as Record<string, unknown>).name
          : null;
    return (
      typeof name !== "string" ||
      !name ||
      name.includes("$") ||
      name.toLowerCase() === gitLabProtectedReviewEnvironment.toLowerCase()
    );
  });
}

function interpolateDefaultInputs(value: unknown): unknown {
  if (typeof value === "string")
    return value.replace(
      /\$\[\[ inputs\.(?:reviewrouter_mr_iid|reviewrouter_head_sha|reviewrouter_target_branch_b64|reviewrouter_target_sha|reviewrouter_merge_base_sha|reviewrouter_request_id) \]\]/gu,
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
