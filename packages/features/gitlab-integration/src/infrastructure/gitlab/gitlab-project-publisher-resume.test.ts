import { describe, expect, it, vi } from "vitest";
import { generateSealedSecretKey, sealSecret } from "@reviewrouter/shared";
import { GitLabInstallationGateway } from "./gitlab-installation-gateway";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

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
    instance: gitLabDotCom(fetchImpl),
    assertCurrent,
  });
  vi.spyOn(gateway, "getProjectSettings").mockResolvedValue(project);
  vi.spyOn(gateway, "lintCiConfig").mockResolvedValue({
    valid: true,
    errors: [],
  });
  return { gateway, fetchImpl, assertCurrent };
}
async function expiredFixture(
  change: Partial<{
    id: number;
    user_id: number;
    active: boolean;
    revoked: boolean;
    scopes: string[];
    expires_at: string;
  }> = {},
  responseHeaders: Record<string, string> = {},
) {
  const key = generateSealedSecretKey();
  const sealed = await sealSecret({
    key,
    plaintext: "expired-bot-secret",
    associatedData: "reviewrouter.gitlab.publisher.v1\n42\n57\n81",
  });
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      variable("REVIEWROUTER_API_URL", "https://api.example.test"),
    )
    .mockResolvedValueOnce(
      variable("REVIEWROUTER_ID_TOKEN_AUDIENCE", "reviewrouter"),
    )
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(
      variable("REVIEWROUTER_GITLAB_CREDENTIAL_KEY", key, true),
    )
    .mockResolvedValueOnce(
      Response.json([
        { id: 901, name: "reviewrouter-publisher-42-57-81.json" },
      ]),
    )
    .mockResolvedValueOnce(
      Response.json({
        version: 1,
        projectId: "42",
        accountId: "57",
        tokenId: "81",
        ...sealed,
      }),
    )
    .mockResolvedValueOnce(Response.json({ id: 57, access_level: 30 }))
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(
      Response.json(
        [
          {
            id: 81,
            user_id: 57,
            active: false,
            revoked: false,
            scopes: ["api"],
            expires_at: "2029-12-31",
            ...change,
          },
        ],
        { headers: responseHeaders },
      ),
    );
  const gateway = new GitLabInstallationGateway({
    token: "human_secret",
    tokenAuthMode: "bearer",
    instance: gitLabDotCom(fetchImpl),
  });
  vi.spyOn(gateway, "getProjectSettings").mockResolvedValue(project);
  vi.spyOn(gateway, "lintCiConfig").mockResolvedValue({
    valid: true,
    errors: [],
  });
  return { gateway, fetchImpl };
}
describe("revalidating an existing GitLab project publisher", () => {
  it("identifies an expired encrypted publisher by its exact inactive OAuth receipt", async () => {
    const f = await expiredFixture();
    const onPublisherValidated = vi.fn();
    await expect(
      f.gateway.assertExistingProjectPublisher({
        ...input,
        onPublisherValidated,
      }),
    ).resolves.toBeUndefined();
    expect(onPublisherValidated).toHaveBeenCalledWith({
      encrypted: true,
      expiresAt: new Date("2029-12-31T00:00:00Z"),
    });
    expect(f.fetchImpl.mock.calls.at(-1)?.[0]).toBe(
      "https://gitlab.com/api/v4/projects/42/service_accounts/57/personal_access_tokens?state=inactive&per_page=100&page=1",
    );
  });
  it.each([
    { revoked: true },
    { user_id: 58 },
    { id: 82 },
    { active: true },
    { expires_at: "2030-02-01" },
    { scopes: ["read_api"] },
  ])("refuses unverified inactive token metadata: %j", async (change) => {
    const f = await expiredFixture(change);
    const onPublisherValidated = vi.fn();
    await expect(
      f.gateway.assertExistingProjectPublisher({
        ...input,
        onPublisherValidated,
      }),
    ).rejects.toThrow("gitlab_project_setup_repair_required");
    expect(onPublisherValidated).not.toHaveBeenCalled();
  });
  it("refuses an incomplete inactive-token list", async () => {
    const f = await expiredFixture({}, { "x-next-page": "2" });
    await expect(
      f.gateway.assertExistingProjectPublisher({
        ...input,
        onPublisherValidated: vi.fn(),
      }),
    ).rejects.toThrow("gitlab_project_setup_repair_required");
  });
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
