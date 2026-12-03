export function isProviderSecretCheckError(error: string): boolean {
  return (
    error === "repository_not_visible_to_github_app" ||
    error === "provider_secret_not_found" ||
    error === "provider_secret_not_available_to_repository" ||
    error === "provider_secret_check_permission_required"
  );
}
