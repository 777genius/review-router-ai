import { describe, expect, it, vi } from "vitest";
import {
  gitLabInstanceId,
  parseUserGitLabBaseUrl,
} from "../../domain/gitlab-instance-registry";
import { resolveUserGitLabInstance } from "./gitlab-instance-resolver";

describe("user GitLab instance URL", () => {
  it("maps aliases of one host to one instance and refuses the rest", () => {
    const canonical = "https://gitlab.acme.example";
    for (const input of [
      "https://GitLab.Acme.Example.",
      " https://gitlab.acme.example:443/ ",
    ])
      expect(parseUserGitLabBaseUrl(input)).toBe(canonical);
    expect(gitLabInstanceId(canonical)).toMatch(/^[0-9a-f]{32}$/u);
    for (const input of [
      "http://gitlab.acme.example",
      "https://user@gitlab.acme.example",
      "https://gitlab.acme.example:8443",
      "https://gitlab.acme.example/group",
      "https://127.0.0.1",
      "https://2130706433",
      "https://localhost",
    ])
      expect(() => parseUserGitLabBaseUrl(input)).toThrow(
        "gitlab_instance_url_invalid",
      );
    for (const input of ["https://gitlab.com.", "https://ALT.gitlab.com"])
      expect(() => parseUserGitLabBaseUrl(input)).toThrow(
        "gitlab_instance_is_gitlab_com",
      );
  });

  it("accepts an instance only when its issuer is its URL", async () => {
    const answering = (issuer: string) =>
      vi.fn<typeof fetch>(async () => Response.json({ issuer }));
    await expect(
      resolveUserGitLabInstance(
        "https://gitlab.acme.example",
        answering("https://gitlab.acme.example"),
      ),
    ).resolves.toMatchObject({
      apiUrl: "https://gitlab.acme.example/api/v4",
    });
    await expect(
      resolveUserGitLabInstance(
        "https://alias.acme.example",
        answering("https://gitlab.acme.example"),
      ),
    ).rejects.toThrow("gitlab_issuer_unsupported");
  });
});
