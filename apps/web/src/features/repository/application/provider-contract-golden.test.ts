import { describe, expect, it } from "vitest";
import { repositorySourceUrl } from "./repository-source-url";

describe("SCM provider contract golden", () => {
  it("keeps repository source links identical per provider", () => {
    expect(
      repositorySourceUrl({
        provider: "github",
        fullName: "777genius/review-router",
      }),
    ).toMatchInlineSnapshot(`"https://github.com/777genius/review-router"`);
    expect(
      repositorySourceUrl({
        provider: "gitlab",
        fullName: "acme/platform/api",
        sourceBaseUrl: "https://gitlab.example.com",
      }),
    ).toMatchInlineSnapshot(`"https://gitlab.example.com/acme/platform/api"`);
    expect(
      repositorySourceUrl({
        provider: "gitlab",
        fullName: "acme/platform/api",
        sourceBaseUrl: null,
      }),
    ).toMatchInlineSnapshot(`"https://gitlab.com/acme/platform/api"`);
  });
});
