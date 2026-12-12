import { describe, expect, it } from "vitest";
import { mergeReviewRouterInclude } from "./gitlab-ci-include-merge";

const INCLUDE =
  'include:\n  - project: "reviewrouter/control"\n    file: "/.gitlab/reviewrouter.yml"\n';

describe("mergeReviewRouterInclude", () => {
  it("never leaves two top-level include keys, whatever the project wrote", () => {
    for (const existing of [
      "\uFEFFinclude:\n  - local: a.yml\n",
      '"include":\n  - local: a.yml\n',
      "include: a.yml\n",
      "include:\n  local: a.yml\n",
    ]) {
      const { content, changed } = mergeReviewRouterInclude(existing, INCLUDE);
      expect(changed).toBe(true);
      expect(content.match(/include\s*"?:/g)).toHaveLength(1);
      expect(content).toContain("reviewrouter/control");
      expect(content).toContain("a.yml");
    }
  });

  it("keeps the project's own file untouched when there is no include yet", () => {
    const own = "# mine\njob:\n  script: [x]\n";
    const { content } = mergeReviewRouterInclude(own, INCLUDE);
    expect(content.startsWith(own)).toBe(true);
    expect(content).toContain(INCLUDE);
  });

  it("recognizes its own include in any spelling and refuses unreadable YAML", () => {
    expect(
      mergeReviewRouterInclude(
        'include:\r\n  - { project: reviewrouter/control, file: "/.gitlab/reviewrouter.yml" }\r\n',
        INCLUDE,
      ).changed,
    ).toBe(false);
    expect(() => mergeReviewRouterInclude("a: 1\na: 2\n", INCLUDE)).toThrow(
      /gitlab_ci_unparseable/,
    );
    expect(() =>
      mergeReviewRouterInclude("- just\n- a list\n", INCLUDE),
    ).toThrow(/gitlab_ci_unparseable/);
  });
});
