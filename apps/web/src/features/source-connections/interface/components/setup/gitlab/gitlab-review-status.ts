import {
  presentGitLabReview,
  type GitLabReviewPresentation,
} from "../../../../application/gitlab-review-presentation";

export type ReviewStatus = {
  status: "active" | "pending" | "paused" | "needs_attention" | "unavailable";
  repositoryId?: string;
  lastReviewUrl?: string;
  presentation: Pick<
    GitLabReviewPresentation,
    "label" | "detail" | "reason" | "runnerHelp"
  >;
};

function hasControlCharacter(value: string): boolean {
  return [...value].some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code < 0x20 || code === 0x7f;
  });
}

export function parseReviewStatus(value: unknown): ReviewStatus | null {
  if (
    value &&
    typeof value === "object" &&
    "mode" in value &&
    value.mode === "review_status" &&
    "status" in value &&
    value.status === "unknown"
  ) {
    return {
      status: "unavailable",
      presentation: presentGitLabReview({ setupStatus: "unknown" }),
    };
  }
  if (
    !value ||
    typeof value !== "object" ||
    !("mode" in value) ||
    value.mode !== "review_status" ||
    !("status" in value) ||
    !["active", "pending", "paused", "needs_attention"].includes(
      String(value.status),
    )
  )
    return null;
  const status = value.status as
    | "active"
    | "pending"
    | "paused"
    | "needs_attention";
  const supplied = "presentation" in value ? value.presentation : null;
  const presentation =
    supplied &&
    typeof supplied === "object" &&
    "label" in supplied &&
    typeof supplied.label === "string" &&
    "detail" in supplied &&
    typeof supplied.detail === "string" &&
    "reason" in supplied &&
    typeof supplied.reason === "string"
      ? {
          label: supplied.label,
          detail: supplied.detail,
          reason: supplied.reason,
          ...("runnerHelp" in supplied &&
          typeof supplied.runnerHelp === "string"
            ? { runnerHelp: supplied.runnerHelp }
            : {}),
        }
      : presentGitLabReview({ setupStatus: status });
  const success =
    supplied && typeof supplied === "object" && "latestSuccess" in supplied
      ? supplied.latestSuccess
      : null;
  return {
    status,
    presentation,
    ...("repositoryId" in value &&
    typeof value.repositoryId === "string" &&
    value.repositoryId.length > 0 &&
    value.repositoryId.length <= 256 &&
    !hasControlCharacter(value.repositoryId)
      ? { repositoryId: value.repositoryId }
      : {}),
    ...(success &&
    typeof success === "object" &&
    "url" in success &&
    typeof success.url === "string"
      ? { lastReviewUrl: success.url }
      : {}),
  };
}

export type Outcome =
  | { readonly mode: "skipped" }
  | { readonly mode: "ci_config_path" | "already_configured" }
  | { readonly mode: "protected_setup_ready" }
  | { readonly mode: "setup_merge_request"; readonly mergeRequestUrl: string };

export function parseOutcome(
  payload: unknown,
  fullName: string,
  origin: string,
): Outcome {
  if (
    !payload ||
    typeof payload !== "object" ||
    !("result" in payload) ||
    !payload.result ||
    typeof payload.result !== "object" ||
    !("mode" in payload.result)
  )
    throw new Error("invalid_result");
  const result = payload.result;
  if (result.mode === "skipped") {
    if (!("installationId" in payload) || payload.installationId !== null)
      throw new Error("invalid_result");
    return { mode: "skipped" };
  }
  if (result.mode === "setup_merge_request") {
    if (
      !("installationId" in payload) ||
      (payload.installationId !== null &&
        (typeof payload.installationId !== "string" || !payload.installationId))
    )
      throw new Error("invalid_result");
  } else if (
    !("installationId" in payload) ||
    typeof payload.installationId !== "string" ||
    !payload.installationId
  )
    throw new Error("invalid_result");
  if (result.mode === "ci_config_path" || result.mode === "already_configured")
    return { mode: result.mode };
  if (result.mode === "protected_setup_ready") return { mode: result.mode };
  if (
    result.mode !== "setup_merge_request" ||
    !("mergeRequestUrl" in result) ||
    typeof result.mergeRequestUrl !== "string"
  )
    throw new Error("invalid_result");
  const url = projectMergeRequestUrl(result.mergeRequestUrl, fullName, origin);
  if (!url) throw new Error("invalid_result");
  return { mode: "setup_merge_request", mergeRequestUrl: url };
}

export function projectMergeRequestUrl(
  value: string | undefined,
  fullName: string,
  origin: string,
): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (
      url.origin !== origin ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !decodeURIComponent(url.pathname).startsWith(
        `/${fullName}/-/merge_requests/`,
      ) ||
      !/^[1-9][0-9]*\/?$/u.test(
        decodeURIComponent(url.pathname).slice(
          `/${fullName}/-/merge_requests/`.length,
        ),
      )
    )
      return null;
    return url.href;
  } catch {
    return null;
  }
}
