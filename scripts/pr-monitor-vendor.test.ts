import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("PR Monitor source-bound archive cohort", () => {
  it("binds all three consumed archives to their declared source and the single host React cohort", () => {
    const vendor = resolve("vendor/pr-monitor");
    const provenance = JSON.parse(
      readFileSync(resolve(vendor, "provenance.json"), "utf8"),
    ) as {
      sourceRepository: string;
      sourceCommit: string;
      sourceTree: string;
      packageVersion: string;
      reactCohort: string;
      artifacts: { file: string; sha256: string }[];
    };
    expect(provenance.sourceRepository).toBe(
      "https://github.com/777genius/pr-monitor",
    );
    expect(provenance.sourceCommit).toMatch(/^[a-f0-9]{40}$/);
    expect(provenance.sourceTree).toMatch(/^[a-f0-9]{40}$/);
    expect(provenance.packageVersion).toBe("0.1.0");
    expect(provenance.reactCohort).toBe("19.2.5");
    const web = JSON.parse(readFileSync("apps/web/package.json", "utf8")) as {
      dependencies: Record<string, string>;
    };
    const workspace = readFileSync("pnpm-workspace.yaml", "utf8");
    expect(web.dependencies.react).toBe("^19.2.5");
    expect(web.dependencies["react-dom"]).toBe("^19.2.5");
    expect(
      provenance.artifacts.map((artifact) => artifact.file).sort(),
    ).toEqual([
      "pr-monitor-core-0.1.0.tgz",
      "pr-monitor-github-0.1.0.tgz",
      "pr-monitor-react-0.1.0.tgz",
    ]);
    for (const artifact of provenance.artifacts) {
      const name = artifact.file
        .replace("pr-monitor-", "@pr-monitor/")
        .replace("-0.1.0.tgz", "");
      expect(web.dependencies[name]).toBe(
        `file:../../vendor/pr-monitor/${artifact.file}`,
      );
      expect(workspace).toContain(
        `  "${name}": "file:vendor/pr-monitor/${artifact.file}"`,
      );
      expect(
        createHash("sha256")
          .update(readFileSync(resolve(vendor, artifact.file)))
          .digest("hex"),
      ).toBe(artifact.sha256);
    }
  });
});
