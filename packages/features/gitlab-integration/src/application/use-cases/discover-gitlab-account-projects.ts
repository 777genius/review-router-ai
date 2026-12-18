import type { ScmRepositoryCatalogPage } from "@reviewrouter/shared";
import type { GitLabAccountProjectsPort } from "../ports/gitlab-account-projects-port";

export async function discoverGitLabAccountProjects(
  input: {
    readonly page?: number | undefined;
    readonly perPage?: number | undefined;
    readonly search?: string | undefined;
  },
  dependencies: { readonly accountProjects: GitLabAccountProjectsPort },
): Promise<ScmRepositoryCatalogPage> {
  const page = input.page ?? 1;
  const perPage = input.perPage ?? 50;
  const search = input.search?.trim();
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(perPage) ||
    perPage < 1 ||
    perPage > 100 ||
    page * perPage > 50_000 ||
    (input.search !== undefined &&
      (input.search.length > 255 || /[\u0000-\u001f\u007f]/u.test(input.search)))
  ) {
    throw new Error("gitlab_account_projects_query_invalid");
  }
  return dependencies.accountProjects.listAccountProjects({
    page,
    perPage,
    ...(search ? { search } : {}),
  });
}
