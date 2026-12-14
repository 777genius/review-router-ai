import { describe, expect, it } from "vitest";
import { createReviewPublicationPlan } from "../../domain/review-publication";
import { GitLabReviewPublisher } from "./gitlab-review-publisher";

describe.skipIf(process.env.RUN_GITLAB_QUICK_ACTION_PROBE !== "1")(
  "GitLab quick-action publication on a disposable merge request",
  () => {
    it("keeps review comments visible without executing model-generated commands", async () => {
      const token = process.env.RR_QA_TOKEN;
      const project = process.env.RR_QA_PROJECT;
      const iid = process.env.RR_QA_MR;
      const label = process.env.RR_QA_LABEL;
      if (
        !token ||
        process.env.CI !== "true" ||
        !project ||
        !/^[1-9][0-9]{0,15}$/u.test(project) ||
        !iid ||
        !/^[1-9][0-9]{0,15}$/u.test(iid) ||
        !label ||
        !/^rr-quick-probe-[0-9]+$/u.test(label)
      )
        throw new Error("gitlab_quick_action_fixture_invalid");
      const root = `https://gitlab.com/api/v4/projects/${project}/merge_requests/${iid}`;
      const request = async <T>(
        url: string,
        method = "GET",
        body?: object,
      ): Promise<T> => {
        const response = await fetch(url, {
          method,
          redirect: "error",
          headers: {
            "PRIVATE-TOKEN": token,
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
          signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok)
          throw new Error(`gitlab_quick_action_http_${response.status}`);
        return response.json() as Promise<T>;
      };
      const user = await request<{ id: number }>(
        "https://gitlab.com/api/v4/user",
      );
      const projectInfo = await request<{
        id: number;
        path_with_namespace: string;
      }>(`https://gitlab.com/api/v4/projects/${project}`);
      if (
        String(projectInfo.id) !== project ||
        !/^[A-Za-z0-9_.-]+\/rr-custody-ci-[0-9]+$/u.test(
          projectInfo.path_with_namespace,
        )
      )
        throw new Error("gitlab_quick_action_fixture_invalid");
      const original = await request<{ labels: string[]; sha: string }>(root);
      expect(original.labels).not.toContain(label);
      await request(`${root}/discussions`, "POST", {
        body: `Control\n\n/label ~${label}`,
      });
      expect((await request<{ labels: string[] }>(root)).labels).toContain(
        label,
      );
      await request(root, "PUT", { remove_labels: label });
      const versions = await request<
        Array<{ base_commit_sha: string; start_commit_sha: string }>
      >(`${root}/versions`);
      const latest = versions[0]!;
      const plan = createReviewPublicationPlan({
        target: {
          provider: "gitlab",
          repositoryExternalId: project,
          repositoryFullName: projectInfo.path_with_namespace,
          changeRequestExternalId: iid,
          headSha: original.sha,
          baseSha: latest.base_commit_sha,
          startSha: latest.start_commit_sha,
        },
        marker: "reviewrouter:quick-action-live-test",
        findings: [
          {
            fingerprint: "quick-action-finding",
            severity: "major",
            title: "Keep commands as text",
            body: `Text\r\n/label ~${label}\n\x60\x60\x60sh\n/label ~${label}\n\x60\x60\x60`,
            location: { filePath: "quick-action-probe.txt", newLine: 1 },
          },
        ],
      });
      const result = await new GitLabReviewPublisher({ token }).publishReview(
        plan,
      );
      expect(result.inlineCommentCount).toBe(1);
      expect((await request<{ labels: string[] }>(root)).labels).not.toContain(
        label,
      );
      const discussions = await request<
        Array<{ notes?: Array<{ author?: { id: number }; body?: string }> }>
      >(`${root}/discussions?per_page=100`);
      const notes = discussions.flatMap((discussion) => discussion.notes ?? []);
      const matching = notes.filter(
        (note) =>
          note.author?.id === user.id &&
          note.body?.includes("finding=quick-action-finding"),
      );
      expect(matching).toHaveLength(1);
      const inline = matching[0];
      expect(inline?.body).toContain(`\\/label ~${label}`);
      expect(inline?.body).toContain(
        `\x60\x60\x60sh\n/label ~${label}\n\x60\x60\x60`,
      );
    }, 60_000);
  },
);
