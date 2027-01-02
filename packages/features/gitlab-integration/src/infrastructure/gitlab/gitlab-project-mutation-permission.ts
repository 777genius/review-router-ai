import { z } from "zod";
import type { GitLabInstance } from "@reviewrouter/shared/scm";
import type { GitLabProjectPermission } from "./gitlab-account-project-roles";

const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const projectSchema = z.object({
  id,
  archived: z.boolean(),
  path_with_namespace: z.string().min(1),
});
const memberSchema = z.object({
  id,
  state: z.literal("active"),
  access_level: z.number().int().min(0).max(50),
  expires_at: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/u)
    .nullable(),
  membership_state: z.literal("active").optional(),
});

/** Read-only proof of this user's effective (including inherited) project role.
 * Never uses the installer's authority or suspends a managed installation.
 */
export async function readGitLabProjectMutationPermission(input: {
  readonly instance: GitLabInstance;
  readonly accessToken: string;
  readonly projectId: string;
  readonly externalUserId: string;
  readonly fullName: string;
  readonly assertCurrent: () => Promise<void>;
  readonly now?: Date;
}): Promise<GitLabProjectPermission> {
  if (
    !/^[1-9][0-9]*$/u.test(input.projectId) ||
    !/^[1-9][0-9]*$/u.test(input.externalUserId)
  )
    throw new Error("repository_mutation_forbidden");
  const read = async (path: string) => {
    await input.assertCurrent();
    const response = await input.instance.fetch(
      `${input.instance.apiUrl}${path}`,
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
    const data: unknown = await response.json();
    await input.assertCurrent();
    return data;
  };
  const project = projectSchema.parse(
    await read(`/projects/${input.projectId}`),
  );
  if (
    String(project.id) !== input.projectId ||
    project.archived ||
    project.path_with_namespace !== input.fullName
  )
    throw new Error("repository_mutation_forbidden");
  const member = memberSchema.parse(
    await read(
      `/projects/${input.projectId}/members/all/${input.externalUserId}`,
    ),
  );
  if (
    String(member.id) !== input.externalUserId ||
    member.access_level < 30 ||
    (member.expires_at !== null &&
      member.expires_at <= (input.now ?? new Date()).toISOString().slice(0, 10))
  )
    throw new Error("repository_mutation_forbidden");
  return member.access_level >= 40 ? "maintain" : "write";
}
