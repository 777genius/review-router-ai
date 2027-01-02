import { describe, expect, it } from "vitest";
import { isScmProviderPort } from "@reviewrouter/shared/scm";
import { githubProviderPort } from "../domain/github-provider-port";

describe("githubProviderPort", () => {
  it("satisfies the shared provider contract", () => {
    expect(isScmProviderPort(githubProviderPort)).toBe(true);
    expect(githubProviderPort.label).toBe("GitHub");
    expect(githubProviderPort.publishing.noteNoun).toBe("comment");
  });

  it("builds repository and blob links", () => {
    expect(githubProviderPort.links.repositoryUrl({ fullName: "o/r" })).toBe(
      "https://github.com/o/r",
    );
    expect(
      githubProviderPort.links.blobUrl({
        repositoryFullName: "o/r",
        sha: "abc",
        filePath: "src/a.ts",
        line: 12,
      }),
    ).toBe("https://github.com/o/r/blob/abc/src/a.ts#L12");
  });
});
