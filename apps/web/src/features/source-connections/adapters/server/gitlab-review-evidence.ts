import { scmProviderCapability } from "@reviewrouter/shared/scm";
import type { PrismaClient } from "@reviewrouter/platform-db";
import type { EffectiveReviewConfiguration } from "@reviewrouter/features-review-config";
import type { GitLabReviewSuccess } from "../../application/gitlab-review-presentation";

type ConfigurationProof =
  | Pick<
      Extract<EffectiveReviewConfiguration, { status: "ready" }>,
      | "status"
      | "source"
      | "version"
      | "workspaceVersion"
      | "repositoryVersion"
      | "effectivePolicyDigest"
    >
  | Exclude<EffectiveReviewConfiguration, { status: "ready" }>;

type Evidence = Readonly<{
  repository_id: string;
  merge_request_number: number | null;
  confirmed_at: Date | null;
  configuration_source: string | null;
  configuration_version: number | null;
  workspace_configuration_version: number | null;
  repository_configuration_version: number | null;
  effective_policy_digest: string | null;
  success_is_current_generation: boolean | null;
  latest_execution_state: string | null;
  latest_completion_state: string | null;
  latest_run_at: Date | null;
}>;

export type GitLabReviewEvidence = Readonly<{
  latestSuccess: GitLabReviewSuccess | null;
  latestRun: Readonly<{
    execution: string;
    completion: string | null;
    updatedAt: Date;
  }> | null;
}>;

/** No raw execution or runtime snapshot reaches the web layer. */
export async function readGitLabReviewEvidence(
  input: Readonly<{
    prisma: Pick<PrismaClient, "$queryRaw">;
    workspaceId: string;
    repositories: readonly Readonly<{
      id: string;
      provider: string;
      sourceBaseUrl: string;
      fullName: string;
    }>[];
    configurations: ReadonlyMap<string, ConfigurationProof>;
  }>,
): Promise<ReadonlyMap<string, GitLabReviewEvidence>> {
  const repositories = input.repositories.filter((repository) =>
    scmProviderCapability(repository.provider, "managedReviewSetup"),
  );
  if (repositories.length === 0) return new Map();
  const rows = await input.prisma.$queryRaw<Evidence[]>`
    SELECT * FROM public.rr_gitlab_review_evidence_v2(${input.workspaceId}, ${repositories.map((repository) => repository.id)}::text[])
  `;
  const byId = new Map(
    repositories.map((repository) => [repository.id, repository]),
  );
  return new Map(
    rows.flatMap((row) => {
      const repository = byId.get(row.repository_id);
      if (!repository) return [];
      const configuration = input.configurations.get(repository.id);
      const url = verifiedMergeRequestUrl(
        repository.sourceBaseUrl,
        repository.fullName,
        row.merge_request_number,
      );
      const latestSuccess =
        url && row.confirmed_at
          ? {
              url,
              confirmedAt: row.confirmed_at,
              currentGeneration: row.success_is_current_generation === true,
              currentConfiguration:
                configuration?.status === "ready" &&
                row.configuration_source === configuration.source &&
                row.configuration_version === configuration.version &&
                row.workspace_configuration_version ===
                  configuration.workspaceVersion &&
                row.repository_configuration_version ===
                  configuration.repositoryVersion &&
                row.effective_policy_digest ===
                  configuration.effectivePolicyDigest,
            }
          : null;
      return [
        [
          repository.id,
          {
            latestSuccess,
            latestRun:
              row.latest_execution_state && row.latest_run_at
                ? {
                    execution: row.latest_execution_state,
                    completion: row.latest_completion_state,
                    updatedAt: row.latest_run_at,
                  }
                : null,
          },
        ] as const,
      ];
    }),
  );
}

function verifiedMergeRequestUrl(
  base: string,
  fullName: string,
  number: number | null,
): string | null {
  try {
    const source = new URL(base);
    if (
      source.protocol !== "https:" ||
      source.origin !== base ||
      source.username ||
      source.password ||
      !number ||
      !Number.isSafeInteger(number) ||
      number < 1
    )
      return null;
    const segments = fullName.split("/");
    if (
      segments.length < 2 ||
      segments.some(
        (part) =>
          !part ||
          part === "." ||
          part === ".." ||
          !/^[A-Za-z0-9_.-]+$/u.test(part),
      )
    )
      return null;
    return `${source.origin}/${segments.map(encodeURIComponent).join("/")}/-/merge_requests/${number}`;
  } catch {
    return null;
  }
}
