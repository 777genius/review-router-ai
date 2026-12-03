export function isMemoryError(error: string): boolean {
  return [
    "contains_code_block",
    "contains_diff_hunk",
    "contains_large_stacktrace",
    "contains_prompt_injection",
    "contains_secret_like_text",
    "memory_active_item_quota_exceeded",
    "memory_dashboard_in_development",
    "memory_disabled",
    "memory_not_found",
    "memory_pending_suggestion_quota_exceeded",
    "memory_safety_blocked",
    "not_repository_maintainer",
    "not_user_owner",
    "not_workspace_admin",
    "permission_service_unavailable",
    "repository_unavailable",
    "too_long",
    "unsafe_for_user_prefs",
  ].includes(error);
}
