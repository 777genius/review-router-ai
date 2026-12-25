import { createHash, randomUUID } from "node:crypto";
import { encryptGitLabPublisherCredential } from "@reviewrouter/features-auth";
import type { ProtectedGitLabPublisherRotation } from "@reviewrouter/features-gitlab-integration";
import type { PrismaClient } from "@reviewrouter/platform-db";
import type { GitLabReviewIngressScope } from "./gitlab-review-ingress-scope";
import type {
  GitLabPublisherRotationScope,
  GitLabPublisherRotationStore,
} from "./gitlab-publisher-rotation";
import type { GitLabWorkerInstances } from "./gitlab-worker-instances";

/** Only the security-definer routines may access or replace bot ciphertext. */
export class PrismaGitLabPublisherRotationStore implements GitLabPublisherRotationStore {
  constructor(
    private readonly prisma: Pick<PrismaClient, "$queryRaw">,
    private readonly instances: Pick<GitLabWorkerInstances, "baseUrls">,
    private readonly env: Readonly<Record<string, string | undefined>>,
  ) {}

  async candidates(after: string, limit: number) {
    const baseUrls = await this.instances.baseUrls();
    return this.prisma.$queryRaw<
      Array<{
        id: string;
        projectId: string;
        scmRepositoryIdentityId: string;
        sourceBaseUrl: string;
      }>
    >`
      SELECT c.*, i.url AS "sourceBaseUrl" FROM unnest(${baseUrls}::text[]) AS i(url)
      CROSS JOIN LATERAL public.rr_gitlab_rotation_candidates(${after}, ${limit}::integer, i.url) c
      ORDER BY c."id" ASC LIMIT ${limit}
    `;
  }

  forScope(scope: GitLabReviewIngressScope): GitLabPublisherRotationScope {
    const base = { ...scope, purpose: "inventory" };
    let credentialHash: string | undefined;
    let activeInput: ProtectedGitLabPublisherRotation | undefined;
    const action = async (
      input: ProtectedGitLabPublisherRotation,
      name: string,
      data: object,
    ) => {
      const target = JSON.stringify({ ...base, ...input, credentialHash });
      const payload = JSON.stringify(data);
      const rows = await this.prisma.$queryRaw<Array<{ changed: boolean }>>`
        SELECT public.rr_gitlab_rotation_change(${target}::jsonb, ${name}, ${payload}::jsonb) AS changed
      `;
      if (rows.length !== 1 || rows[0]?.changed !== true)
        throw new Error("gitlab_rotation_scope_changed");
    };
    return {
      readDue: async () => {
        const target = JSON.stringify(base);
        const rows = await this.prisma.$queryRaw<
          Array<{
            provisioningId: string;
            projectId: string;
            accountId: string;
            tokenId: string;
            installationId: string;
            ciphertext: string;
            expiresAt: Date;
          }>
        >`SELECT * FROM public.rr_gitlab_rotation_read(${target}::jsonb)`;
        if (rows.length > 1) throw new Error("gitlab_rotation_scope_changed");
        const row = rows[0];
        if (!row) return null;
        credentialHash = createHash("sha256")
          .update(row.ciphertext, "utf8")
          .digest("hex");
        return row;
      },
      beginRotation: async (input) => {
        if (!credentialHash) throw new Error("gitlab_rotation_scope_changed");
        const rotationAttemptId = randomUUID();
        await action(input, "claim", { rotationAttemptId });
        activeInput = input;
        return rotationAttemptId;
      },
      assertRotation: (input, rotationAttemptId) =>
        action(input, "check", { rotationAttemptId }),
      recordRotationToken: (input) => action(input, "token", input),
      recordRotationFile: (input) => action(input, "stored", input),
      completeRotation: (input) => action(input, "complete", input),
      requireRepair: (input, rotationAttemptId) =>
        action(input, "repair", { rotationAttemptId }),
      replace: async (input) => {
        const identity = {
          provisioningId: input.provisioningId,
          projectId: input.projectId,
          accountId: input.accountId,
          tokenId: input.tokenId,
          expiresAt: input.expiresAt,
        };
        const ciphertext = encryptGitLabPublisherCredential(
          identity,
          input.token,
          this.env,
        );
        // Populated by beginRotation; replacement cannot happen before that claim.
        if (
          !activeInput ||
          activeInput.attemptId !== input.provisioningId ||
          activeInput.projectId !== input.projectId ||
          activeInput.workspaceId !== input.workspaceId ||
          activeInput.userId !== input.userId ||
          activeInput.authorizationId !== input.authorizationId ||
          activeInput.authorizationRevision !== input.authorizationRevision ||
          activeInput.accountId !== input.accountId ||
          activeInput.tokenId !== input.oldTokenId
        )
          throw new Error("gitlab_rotation_scope_changed");
        await action(activeInput, "replace", {
          rotationAttemptId: input.rotationAttemptId,
          replacementTokenId: input.tokenId,
          ciphertext,
          expiresAt: input.expiresAt.toISOString(),
        });
      },
    };
  }
}
