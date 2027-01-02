import { describe, expect, it } from "vitest";
import { isScmProviderPort } from "@reviewrouter/shared/scm";
import { gitlabProviderPort } from "../domain/gitlab-provider-port";

describe("gitlabProviderPort", () => {
  it("satisfies the shared provider contract", () => {
    expect(isScmProviderPort(gitlabProviderPort)).toBe(true);
    expect(gitlabProviderPort.label).toBe("GitLab");
    expect(gitlabProviderPort.publishing.noteNoun).toBe("note");
  });

  it("builds repository and blob links on self-managed bases", () => {
    expect(
      gitlabProviderPort.links.repositoryUrl({
        fullName: "g/s/p",
        sourceBaseUrl: "https://git.example.com/",
      }),
    ).toBe("https://git.example.com/g/s/p");
    expect(
      gitlabProviderPort.links.blobUrl({
        repositoryFullName: "g/s/p",
        sourceBaseUrl: "https://git.example.com",
        sha: "abc",
        filePath: "src/a.ts",
        line: 3,
      }),
    ).toBe("https://git.example.com/g/s/p/-/blob/abc/src/a.ts#L3");
  });
});
