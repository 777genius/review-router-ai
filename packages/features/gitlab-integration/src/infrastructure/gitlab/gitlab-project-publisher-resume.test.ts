import { describe, expect, it, vi } from "vitest";
import { GitLabInstallationGateway } from "./gitlab-installation-gateway";

const project = {
  projectId: "42",
  fullName: "team/project",
  defaultBranch: "main",
  ciConfigPath: ".gitlab/reviewrouter.yml@team/control",
  hasRootCiConfig: false,
  canEditProjectSettings: true,
  canCreateMergeRequest: true,
};
const input = {
  projectId: "42",
  accountId: "57",
  tokenId: "81",
  controlProjectPath: "team/control",
  apiBaseUrl: "https://api.example.test",
  audience: "reviewrouter",
  now: new Date("2030-01-01T00:00:00Z"),
};
function variable(key: string, value: string, masked = false) {
  return Response.json({
    key,
    value,
    environment_scope: "*",
    masked,
    protected: false,
    raw: true,
    variable_type: "env_var",
  });
}
function fixture(
  overrides: {
    tokenId?: number;
    masked?: boolean;
    memberLevel?: number;
    expiry?: string;
    beforeVariables?: Response[];
  } = {},
) {
  const fetchImpl = vi.fn<typeof fetch>();
  for (const response of overrides.beforeVariables ?? []) {
    fetchImpl.mockResolvedValueOnce(response);
  }
  fetchImpl
    .mockResolvedValueOnce(
      variable("REVIEWROUTER_API_URL", "https://api.example.test"),
    )
    .mockResolvedValueOnce(
      variable("REVIEWROUTER_ID_TOKEN_AUDIENCE", "reviewrouter"),
    )
    .mockResolvedValueOnce(
      variable(
        "REVIEWROUTER_GITLAB_TOKEN",
        "project_secret",
        overrides.masked ?? true,
      ),
    )
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(
      Response.json({ id: 57, access_level: overrides.memberLevel ?? 30 }),
    )
    .mockResolvedValueOnce(
      Response.json({
        id: overrides.tokenId ?? 81,
        user_id: 57,
        active: true,
        revoked: false,
        scopes: ["api"],
        expires_at: overrides.expiry ?? "2030-02-01",
      }),
    );
  const assertCurrent = vi.fn(async () => {});
  const gateway = new GitLabInstallationGateway({
    token: "human_secret",
    tokenAuthMode: "bearer",
    fetchImpl,
    assertCurrent,
  });
  vi.spyOn(gateway, "getProjectSettings").mockResolvedValue(project);
  vi.spyOn(gateway, "lintCiConfig").mockResolvedValue({
    valid: true,
    errors: [],
  });
  return { gateway, fetchImpl, assertCurrent };
}
describe("revalidating an existing GitLab project publisher", () => {
  it("checks CI, variable properties, project membership and the exact token without exposing it", async () => {
    const f = fixture();
    await expect(
      f.gateway.assertExistingProjectPublisher(input),
    ).resolves.toBeUndefined();
    expect(f.fetchImpl).toHaveBeenCalledTimes(6);
    expect(f.fetchImpl.mock.calls[5]?.[0]).toBe(
      "https://gitlab.com/api/v4/personal_access_tokens/self",
    );
    expect(f.fetchImpl.mock.calls[5]?.[1]).toMatchObject({
      headers: { "PRIVATE-TOKEN": "project_secret" },
      redirect: "error",
    });
    expect(f.assertCurrent).toHaveBeenCalled();
  });
  it.each([
    { tokenId: 82 },
    { masked: false },
    { memberLevel: 20 },
    { memberLevel: 40 },
    { expiry: "2029-12-31" },
    { expiry: "2030-02-31" },
  ])("refuses changed or expired provider authority: %j", async (change) => {
    const f = fixture(change);
    await expect(
      f.gateway.assertExistingProjectPublisher(input),
    ).rejects.toThrow("gitlab_project_setup_repair_required");
  });
  it("accepts an explicitly configured root CI path after merge", async () => {
    const f = fixture();
    vi.mocked(f.gateway.getProjectSettings).mockResolvedValue({
      ...project,
      ciConfigPath: ".gitlab-ci.yml",
      hasRootCiConfig: true,
    });
    vi.spyOn(f.gateway, "validateSetupMergeRequest").mockResolvedValue({
      status: "unchanged",
    });
    await expect(
      f.gateway.assertExistingProjectPublisher(input),
    ).resolves.toBeUndefined();
  });

  it.each([true, false])(
    "reuses only a matching open setup MR (matches: %s)",
    async (matches) => {
      const content = "include: []\n";
      const webUrl = "https://gitlab.com/team/project/-/merge_requests/9";
      const f = fixture({
        beforeVariables: [
          Response.json({ id: 7 }),
          Response.json([
            {
              iid: 9,
              title: "Install ReviewRouter",
              author: { id: 7 },
              source_branch: "reviewrouter/setup-42-20300101000000",
              source_project_id: 42,
              target_project_id: 42,
              web_url: webUrl,
            },
          ]),
          Response.json({
            encoding: "base64",
            content: Buffer.from(matches ? content : "different").toString(
              "base64",
            ),
          }),
        ],
      });
      vi.mocked(f.gateway.getProjectSettings).mockResolvedValue({
        ...project,
        ciConfigPath: ".gitlab-ci.yml",
        hasRootCiConfig: true,
      });
      vi.spyOn(f.gateway, "validateSetupMergeRequest").mockResolvedValue({
        status: "ready",
        prepared: {
          baseSha: "a".repeat(40),
          files: [{ action: "update", path: ".gitlab-ci.yml", content }],
        },
      });
      const result = f.gateway.assertExistingProjectPublisher(input);
      if (matches) {
        await expect(result).resolves.toEqual({ iid: "9", webUrl });
        expect(f.fetchImpl).toHaveBeenCalledTimes(9);
      } else {
        await expect(result).rejects.toThrow(
          "gitlab_project_setup_repair_required",
        );
        expect(f.fetchImpl).toHaveBeenCalledTimes(3);
      }
      expect(
        f.fetchImpl.mock.calls.every(([, init]) => init?.method === "GET"),
      ).toBe(true);
    },
  );

  it("refuses a foreign CI path before reading the token", async () => {
    const f = fixture();
    vi.mocked(f.gateway.getProjectSettings).mockResolvedValue({
      ...project,
      ciConfigPath: "foreign.yml",
    });
    await expect(
      f.gateway.assertExistingProjectPublisher(input),
    ).rejects.toThrow("gitlab_project_setup_repair_required");
    expect(f.fetchImpl).not.toHaveBeenCalled();
  });
});
