import type {
  ScmRepositoryCatalogEntry,
  ScmRepositoryCatalogPage,
} from "@reviewrouter/shared";

export function mapGitLabAccountProjects(input: {
  readonly payload: unknown;
  readonly headers: Headers;
  readonly sourceBaseUrl: string;
  readonly page: number;
  readonly perPage: number;
}): ScmRepositoryCatalogPage {
  if (!Array.isArray(input.payload) || input.payload.length > input.perPage) {
    throw new Error("gitlab_account_projects_response_invalid");
  }
  const repositories: ScmRepositoryCatalogEntry[] = [];
  const seen = new Set<number>();
  for (const value of input.payload) {
    if (
      !value ||
      typeof value !== "object" ||
      typeof value.id !== "number" ||
      !Number.isSafeInteger(value.id) ||
      value.id < 1 ||
      typeof value.path_with_namespace !== "string" ||
      typeof value.archived !== "boolean" ||
      !["public", "internal", "private"].includes(value.visibility) ||
      (value.default_branch !== null &&
        typeof value.default_branch !== "string")
    ) {
      throw new Error("gitlab_account_projects_response_invalid");
    }
    const fullName: string = value.path_with_namespace;
    const segments = fullName.split("/");
    if (
      segments.length < 2 ||
      segments.some(
        (segment) => !segment || segment === "." || segment === "..",
      ) ||
      /[\u0000-\u001f\u007f]/u.test(fullName) ||
      seen.has(value.id)
    ) {
      throw new Error("gitlab_account_projects_response_invalid");
    }
    seen.add(value.id);
    if (value.archived) continue;
    repositories.push({
      provider: "gitlab",
      sourceBaseUrl: input.sourceBaseUrl,
      externalRepositoryId: String(value.id),
      fullName,
      owner: segments.slice(0, -1).join("/"),
      name: segments[segments.length - 1]!,
      defaultBranch: value.default_branch,
      visibility: value.visibility,
    });
  }

  return {
    repositories,
    page: input.page,
    perPage: input.perPage,
    nextPage: nextPage(input),
  };
}

function nextPage(input: {
  readonly payload: unknown;
  readonly headers: Headers;
  readonly page: number;
  readonly perPage: number;
}): number | null {
  const header = input.headers.get("x-next-page");
  const hasNextLink = /;\s*rel="?next"?(?:\s*;|\s*,|\s*$)/i.test(
    input.headers.get("link") ?? "",
  );
  // GitLab.com can omit total and page headers. Never follow a provider URL
  // carrying arbitrary parameters or origins; only advance our own page.
  const next =
    header === null
      ? hasNextLink ||
        (!input.headers.has("link") &&
          Array.isArray(input.payload) &&
          input.payload.length === input.perPage)
      : header !== "";
  if (!next) return null;
  if (
    header !== null &&
    (!/^[1-9][0-9]*$/u.test(header) || Number(header) !== input.page + 1)
  ) {
    throw new Error("gitlab_account_projects_pagination_invalid");
  }
  if ((input.page + 1) * input.perPage > 50_000) {
    throw new Error("gitlab_account_projects_search_required");
  }
  return input.page + 1;
}
