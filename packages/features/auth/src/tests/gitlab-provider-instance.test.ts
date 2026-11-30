import { describe, expect, it } from "vitest";
import {
  assertGitLabProviderInstance,
  GitLabIdentityInstanceError,
  normalizeGitLabProviderInstance,
} from "../domain/gitlab-provider-instance";

describe("GitLab provider instance", () => {
  it("normalizes the configured base without discarding a relative-URL namespace", () => {
    expect(
      normalizeGitLabProviderInstance("https://GITLAB.example.test:443/team/"),
    ).toBe("https://gitlab.example.test/team");
    expect(
      normalizeGitLabProviderInstance("https://gitlab.example.test/team"),
    ).not.toBe(
      normalizeGitLabProviderInstance("https://gitlab.example.test/other"),
    );
    expect(
      normalizeGitLabProviderInstance("http://localhost:3456/gitlab/"),
    ).toBe("http://localhost:3456/gitlab");
  });

  it.each([
    "",
    "   ",
    "not-a-url",
    "http://gitlab.example.test",
    "ftp://localhost",
    "https://user:password@gitlab.example.test",
    "https://gitlab.example.test?instance=other",
    "https://gitlab.example.test#other",
  ])("refuses missing or noncanonical identity authority input %j", (value) => {
    expect(() => normalizeGitLabProviderInstance(value)).toThrow(
      GitLabIdentityInstanceError,
    );
  });

  it("distinguishes unscoped legacy quarantine from a known instance conflict", () => {
    const instance = "https://gitlab.example.test";
    expect(() => assertGitLabProviderInstance(instance, null)).toThrow(
      "gitlab_identity_instance_quarantined",
    );
    expect(() =>
      assertGitLabProviderInstance(instance, "https://other.example.test"),
    ).toThrow("gitlab_identity_instance_conflict");
    expect(() =>
      assertGitLabProviderInstance(instance, instance),
    ).not.toThrow();
  });
});
