import { z } from "zod";
import { type GitLabInstance } from "@reviewrouter/shared/scm";

const pageSchema = z
  .array(
    z.object({ id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) }),
  )
  .max(100);
const maxPages = 200;

/** GitHub permission names, so dashboard policy stays provider-neutral. */
export type GitLabProjectPermission = "maintain" | "write";

/**
 * The current user's projects by GitLab role. `min_access_level` uses GitLab's
 * computed project authorizations, so inherited and invited-group roles count.
 * Any failure rejects the whole read: a partial result is never published.
 */
export async function listGitLabProjectPermissions(input: {
  readonly accessToken: string;
  readonly assertCurrent: () => Promise<void>;
  readonly instance: GitLabInstance;
}): Promise<ReadonlyMap<string, GitLabProjectPermission>> {
  const result = new Map<string, GitLabProjectPermission>();
  // Developer first: the Maintainer read then raises the matching projects.
  for (const [minAccessLevel, permission] of [
    [30, "write"],
    [40, "maintain"],
  ] as const) {
    let after = 0;
    for (let page = 0; ; page += 1) {
      if (page === maxPages) throw new Error("gitlab_project_roles_too_large");
      await input.assertCurrent();
      const response = await input.instance.fetch(
        `${input.instance.apiUrl}/projects?min_access_level=${minAccessLevel}&simple=true&archived=false&order_by=id&sort=asc&per_page=100&id_after=${after}`,
        {
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${input.accessToken}`,
          },
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (!response.ok) throw new Error(`gitlab_api_error_${response.status}`);
      const projects = pageSchema.parse(await response.json());
      for (const project of projects) {
        if (project.id <= after)
          throw new Error("gitlab_project_roles_pagination_invalid");
        after = project.id;
        result.set(String(project.id), permission);
      }
      if (projects.length < 100) break;
    }
  }
  await input.assertCurrent();
  return result;
}
