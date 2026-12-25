import { describe, expect, it, vi } from "vitest";
import { GitLabInstallationGateway } from "./gitlab-installation-gateway";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

const projectId = "42";
const accountId = "57";
const tokenId = "81";
const token = "glpat-synthetic-test-only";

describe("encrypted GitLab project publisher", () => {
  it.each([0, 99])(
    "creates ciphertext and reconciles with %i unrelated secure files",
    async (otherFiles) => {
      const variables = new Map<string, Record<string, unknown>>();
      variables.set("REVIEWROUTER_API_URL", {
        key: "REVIEWROUTER_API_URL",
        value: "https://api.example.test",
        environment_scope: "*",
        masked: false,
        protected: false,
        raw: true,
        variable_type: "env_var",
      });
      variables.set("REVIEWROUTER_ID_TOKEN_AUDIENCE", {
        key: "REVIEWROUTER_ID_TOKEN_AUDIENCE",
        value: "reviewrouter",
        environment_scope: "*",
        masked: false,
        protected: false,
        raw: true,
        variable_type: "env_var",
      });
      let saved: { id: number; name: string; content: string } | undefined;
      const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
        const href = String(url);
        const method = init?.method ?? "GET";
        expect(init?.redirect).toBe("error");
        if (
          href.endsWith(`/projects/${projectId}/secure_files`) &&
          method === "POST"
        ) {
          const form = init?.body as FormData;
          const name = form.get("name");
          const file = form.get("file");
          if (typeof name !== "string" || !(file instanceof Blob))
            throw new Error("invalid_form");
          const content = await file.text();
          expect(content).not.toContain(token);
          saved = { id: 901, name, content };
          const digest = await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(content),
          );
          const checksum = Array.from(new Uint8Array(digest), (byte) =>
            byte.toString(16).padStart(2, "0"),
          ).join("");
          return Response.json(
            { id: saved.id, name, checksum, checksum_algorithm: "sha256" },
            { status: 201 },
          );
        }
        if (
          href.endsWith(`/projects/${projectId}/variables`) &&
          method === "POST"
        ) {
          const value = JSON.parse(String(init?.body)) as Record<
            string,
            unknown
          >;
          variables.set(String(value.key), {
            ...value,
            environment_scope: "*",
          });
          return Response.json({}, { status: 201 });
        }
        const match = /\/variables\/([^/?]+)$/u.exec(href);
        if (match && method === "GET") {
          const value = variables.get(match[1]!);
          return value
            ? Response.json(value)
            : new Response(null, { status: 404 });
        }
        if (
          href.endsWith(
            `/projects/${projectId}/secure_files?per_page=100&page=1`,
          )
        )
          return Response.json([
            ...Array.from({ length: otherFiles }, (_, index) => ({
              id: 1000 + index,
              name: `user-file-${index}`,
            })),
            ...(saved ? [{ id: saved.id, name: saved.name }] : []),
          ]);
        if (href.endsWith(`/projects/${projectId}/secure_files/901/download`))
          return new Response(saved?.content ?? "", { status: 200 });
        if (href.endsWith(`/projects/${projectId}/members/all/${accountId}`))
          return Response.json({ id: 57, access_level: 30 });
        if (href.endsWith("/personal_access_tokens/self")) {
          expect(
            (init?.headers as Record<string, string>)["PRIVATE-TOKEN"],
          ).toBe(token);
          return Response.json({
            id: 81,
            user_id: 57,
            active: true,
            revoked: false,
            scopes: ["api"],
            expires_at: "2030-02-01",
          });
        }
        throw new Error(`unexpected_request:${method}:${href}`);
      }) as unknown as typeof fetch;
      const gateway = new GitLabInstallationGateway({
        token: "human-oauth-secret",
        tokenAuthMode: "bearer",
        instance: gitLabDotCom(fetchImpl),
      });
      const key = await gateway.createEncryptedProjectPublisher({
        projectId,
        accountId,
        tokenId,
        token,
      });
      await gateway.createProjectReviewVariable({
        target: { kind: "project", id: projectId },
        key: "REVIEWROUTER_GITLAB_CREDENTIAL_KEY",
        value: key,
        masked: true,
        protected: false,
        raw: true,
      });
      vi.spyOn(gateway, "getProjectSettings").mockResolvedValue({
        projectId,
        fullName: "team/project",
        defaultBranch: "main",
        ciConfigPath: ".gitlab/reviewrouter.yml@team/control",
        hasRootCiConfig: false,
        canEditProjectSettings: true,
        canCreateMergeRequest: true,
      });
      vi.spyOn(gateway, "lintCiConfig").mockResolvedValue({
        valid: true,
        errors: [],
      });
      await expect(
        gateway.assertExistingProjectPublisher({
          projectId,
          accountId,
          tokenId,
          controlProjectPath: "team/control",
          apiBaseUrl: "https://api.example.test",
          audience: "reviewrouter",
          now: new Date("2030-01-01T00:00:00Z"),
        }),
      ).resolves.toBeUndefined();
      expect(JSON.stringify([...variables.values(), saved])).not.toContain(
        token,
      );
    },
  );

  it("does not replay an upload when the provider outcome is unknown", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error("network detail"));
    const gateway = new GitLabInstallationGateway({
      token: "human-oauth-secret",
      tokenAuthMode: "bearer",
      instance: gitLabDotCom(fetchImpl),
    });
    await expect(
      gateway.createEncryptedProjectPublisher({
        projectId,
        accountId,
        tokenId,
        token,
      }),
    ).rejects.toThrow("gitlab_project_setup_repair_required");
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it.each(["duplicate", "other-publisher", "lock", "missing", "incomplete"])(
    "requires repair when the uploaded file has a %s listing",
    async (condition) => {
      const name = `reviewrouter-publisher-${projectId}-${accountId}-${tokenId}.json`;
      const fetchImpl = vi.fn(
        async (_url: string | URL, init?: RequestInit) => {
          if (init?.method === "POST") {
            const file = (init.body as FormData).get("file") as Blob;
            const digest = await crypto.subtle.digest(
              "SHA-256",
              await file.arrayBuffer(),
            );
            const checksum = Array.from(new Uint8Array(digest), (byte) =>
              byte.toString(16).padStart(2, "0"),
            ).join("");
            return Response.json(
              { id: 901, name, checksum, checksum_algorithm: "sha256" },
              { status: 201 },
            );
          }
          const own = { id: 901, name };
          const files = condition === "missing" ? [] : [own];
          if (condition === "duplicate") files.push({ id: 902, name });
          if (condition === "other-publisher")
            files.push({
              id: 902,
              name: `reviewrouter-publisher-${projectId}-58-82.json`,
            });
          if (condition === "lock")
            files.push({
              id: 902,
              name: `reviewrouter-publisher-lock-${projectId}-${accountId}`,
            });
          return Response.json(files, {
            headers: condition === "incomplete" ? { "x-next-page": "2" } : {},
          });
        },
      );
      const gateway = new GitLabInstallationGateway({
        token: "human-oauth-secret",
        tokenAuthMode: "bearer",
        instance: gitLabDotCom(fetchImpl as unknown as typeof fetch),
      });
      await expect(
        gateway.createEncryptedProjectPublisher({
          projectId,
          accountId,
          tokenId,
          token,
        }),
      ).rejects.toThrow("gitlab_project_setup_repair_required");
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    },
  );
});
