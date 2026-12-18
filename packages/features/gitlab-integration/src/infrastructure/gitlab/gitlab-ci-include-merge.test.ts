import { describe, expect, it } from "vitest";
import { parseAllDocuments } from "yaml";
import { mergeReviewRouterInclude } from "./gitlab-ci-include-merge";

const INCLUDE =
  'include:\n  - project: "reviewrouter/control"\n    file: "/.gitlab/reviewrouter.yml"\n';

describe("mergeReviewRouterInclude", () => {
  it("preserves pipeline inputs when extending an existing include list", () => {
    const original = [
      "spec:",
      "  inputs:",
      "    environment:",
      '      default: "staging"',
      "---",
      "include:",
      "  - local: existing.yml",
      "job:",
      '  script: echo "$[[ inputs.environment ]]"',
      "",
    ].join("\n");
    const merged = mergeReviewRouterInclude(original, INCLUDE);
    const [header, pipeline] = parseAllDocuments(merged.content);
    expect(header?.toJS()).toEqual({
      spec: { inputs: { environment: { default: "staging" } } },
    });
    expect(pipeline?.toJS()).toEqual({
      include: [
        { local: "existing.yml" },
        { project: "reviewrouter/control", file: "/.gitlab/reviewrouter.yml" },
      ],
      job: { script: 'echo "$[[ inputs.environment ]]"' },
    });
    expect(mergeReviewRouterInclude(merged.content, INCLUDE).changed).toBe(
      false,
    );
  });

  it("refuses an unsupported multi-document header when an include needs editing", () => {
    expect(() =>
      mergeReviewRouterInclude("unknown: true\n---\ninclude: a.yml\n", INCLUDE),
    ).toThrow(/gitlab_ci_unparseable/);
  });
  it("adds the repository-hosted include without replacing other includes", () => {
    const url =
      "https://raw.githubusercontent.com/777genius/review-router-ai/main/deploy/gitlab/reviewrouter.yml";
    const desired = `include:\n  - remote: "${url}"\n`;
    const merged = mergeReviewRouterInclude(
      "include:\n  - local: a.yml\njob:\n  script: [x]\n",
      desired,
    );
    expect(merged.changed).toBe(true);
    expect(merged.content).toContain("local: a.yml");
    expect(mergeReviewRouterInclude(merged.content, desired).changed).toBe(
      false,
    );
    expect(() =>
      mergeReviewRouterInclude(
        `include:\n  - remote: "${url.replace("/main/", "/old/")}"\n`,
        desired,
      ),
    ).toThrow(/gitlab_ci_unparseable/);
    expect(() =>
      mergeReviewRouterInclude(
        'include:\n  - project: "777genius/review-router"\n    file: "/.gitlab/reviewrouter.yml"\n',
        desired,
      ),
    ).toThrow(/gitlab_ci_unparseable/);
    expect(() =>
      mergeReviewRouterInclude(
        'include:\n  - project: "custom/control"\n    file: "/.gitlab/reviewrouter.yml"\n',
        desired,
      ),
    ).toThrow(/gitlab_ci_unparseable/);
    expect(() =>
      mergeReviewRouterInclude(
        desired + "    rules: [{ when: never }]\n",
        desired,
      ),
    ).toThrow(/gitlab_ci_unparseable/);
  });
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
    expect(() =>
      mergeReviewRouterInclude(
        "include: a.yml\ninclude:\n  - local: b.yml\n",
        INCLUDE,
      ),
    ).toThrow(/gitlab_ci_unparseable/);
    expect(() =>
      mergeReviewRouterInclude("- just\n- a list\n", INCLUDE),
    ).toThrow(/gitlab_ci_unparseable/);
  });

  it("resolves YAML merge keys and aliases in document context", () => {
    const own =
      "include:\n  - &shared\n    project: other/control\n    file: /a.yml\n  - <<: *shared\n    file: /b.yml\n";
    const merged = mergeReviewRouterInclude(own, INCLUDE);
    expect(merged.changed).toBe(true);
    expect(merged.content).toContain("<<: *shared");
    expect(merged.content).toContain("reviewrouter/control");
  });

  it("refuses a matching include with a different ref or execution options", () => {
    const desired = INCLUDE + "    ref: main\n";
    expect(mergeReviewRouterInclude(desired, desired).changed).toBe(false);
    expect(() =>
      mergeReviewRouterInclude(INCLUDE + "    ref: old\n", desired),
    ).toThrow(/gitlab_ci_unparseable/);
    expect(() =>
      mergeReviewRouterInclude(
        desired + "    rules: [{ when: never }]\n",
        desired,
      ),
    ).toThrow(/gitlab_ci_unparseable/);
  });

  it("leaves the project's own lines alone when it extends an include list", () => {
    const own =
      "include:\n  - local: a.yml\njob:\n  variables:\n    MODE: 0777\n  script: [x, y]\n  rules: [{ if: $CI }]\n  after_script:\n    - echo a very long line that must not be wrapped by the printer at eighty columns, ever\n";
    const { content } = mergeReviewRouterInclude(own, INCLUDE);
    expect(content).toContain("MODE: 0777");
    expect(content).toContain("script: [x, y]");
    expect(content).toContain(
      "echo a very long line that must not be wrapped by the printer at eighty columns, ever",
    );
  });

  it("fills an empty include key and tolerates repeated job keys and several documents", () => {
    const empty = mergeReviewRouterInclude(
      "include:\njob:\n  script: [x]\n",
      INCLUDE,
    );
    expect(empty.changed).toBe(true);
    expect(empty.content).toContain("reviewrouter/control");
    expect(empty.content).not.toMatch(/-\s*\n/);
    // Psych keeps the last repeated key and reads every document.
    expect(mergeReviewRouterInclude("a: 1\na: 2\n", INCLUDE).changed).toBe(
      true,
    );
    expect(
      mergeReviewRouterInclude(
        "spec:\n  inputs: {}\n---\njob:\n  script: [x]\n",
        INCLUDE,
      ).changed,
    ).toBe(true);
  });
});
