import { describe, expect, it, vi } from "vitest";
import { gitLabInstance } from "@reviewrouter/shared/scm";
import { readGitLabProjectMutationPermission } from "./gitlab-project-mutation-permission";

function fixture(
  overrides: { project?: object; member?: object; status?: number } = {},
) {
  const fetch = vi.fn(async (url: string | URL | Request) =>
    Response.json(
      String(url).endsWith("/projects/42")
        ? {
            id: 42,
            archived: false,
            path_with_namespace: "team/project",
            ...overrides.project,
          }
        : {
            id: 7,
            state: "active",
            access_level: 40,
            expires_at: null,
            ...overrides.member,
          },
      { status: overrides.status ?? 200 },
    ),
  );
  const assertCurrent = vi.fn(async () => {});
  return {
    fetch,
    assertCurrent,
    input: {
      instance: gitLabInstance("https://gitlab.example.com", fetch),
      accessToken: "test-token",
      projectId: "42",
      externalUserId: "7",
      fullName: "team/project",
      assertCurrent,
      now: new Date("2026-12-26T10:00:00Z"),
    },
  };
}

describe("GitLab live project mutation permission", () => {
  it.each([
    [30, "write"],
    [40, "maintain"],
    [50, "maintain"],
  ] as const)(
    "maps effective inherited role %s to %s",
    async (access_level, permission) => {
      const { input, fetch, assertCurrent } = fixture({
        member: { access_level },
      });
      await expect(readGitLabProjectMutationPermission(input)).resolves.toBe(
        permission,
      );
      expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
        "https://gitlab.example.com/api/v4/projects/42",
        "https://gitlab.example.com/api/v4/projects/42/members/all/7",
      ]);
      expect(assertCurrent).toHaveBeenCalledTimes(4);
      expect(fetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ redirect: "error" }),
      );
    },
  );
  it.each([
    { member: { access_level: 20 } },
    { member: { id: 8 } },
    { member: { state: "blocked" } },
    { member: { membership_state: "awaiting" } },
    { member: { expires_at: "2026-12-25" } },
    { member: { expires_at: "2026-12-26" } },
    { member: { expires_at: "invalid" } },
    { project: { id: 43 } },
    { project: { archived: true } },
    { project: { path_with_namespace: "foreign/project" } },
    { status: 403 },
    { status: 404 },
  ])("denies insufficient, stale or mismatched facts %j", async (facts) => {
    await expect(
      readGitLabProjectMutationPermission(fixture(facts).input),
    ).rejects.toThrow();
  });
  it("stops when the grant changes during IO", async () => {
    const { input, assertCurrent, fetch } = fixture();
    assertCurrent.mockRejectedValueOnce(new Error("gitlab_connection_changed"));
    await expect(readGitLabProjectMutationPermission(input)).rejects.toThrow(
      "gitlab_connection_changed",
    );
    expect(fetch).not.toHaveBeenCalled();
  });
});
