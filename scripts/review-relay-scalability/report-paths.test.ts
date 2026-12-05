import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { reportPathsAlias } from "./runner";

describe("relay measured report path identity", () => {
  it("follows a symlink before resolving a following parent traversal", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "relay-report-alias-"));
    try {
      const raw = path.join(root, "tmp", "review-relay-scalability");
      const config = path.join(root, "config");
      const child = path.join(raw, "child");
      await Promise.all([
        mkdir(child, { recursive: true }),
        mkdir(config, { recursive: true }),
      ]);
      const baseline = path.join(raw, "short-steady.json");
      await writeFile(baseline, '{"baseline":true}\n');
      await symlink(child, path.join(config, "link"), "dir");

      // Keep the symlink and parent traversal intact; path.join would
      // normalize them lexically before the filesystem resolves the link.
      const alias = `${path.join(config, "link")}/../short-steady.json`;
      expect(await reportPathsAlias(alias, baseline)).toBe(true);
      expect(
        await reportPathsAlias(path.join(config, "other.json"), baseline),
      ).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it.each(["absolute", "relative"] as const)(
    "preserves traversal in the %s target of a dangling baseline link",
    async (kind) => {
      const root = await mkdtemp(path.join(tmpdir(), "relay-report-alias-"));
      try {
        const raw = path.join(root, "raw");
        const config = path.join(root, "config");
        const child = path.join(raw, "child");
        await Promise.all([mkdir(child, { recursive: true }), mkdir(config)]);
        await symlink(child, path.join(config, "link"), "dir");
        const baseline = path.join(root, "baseline-link.json");
        await symlink(
          kind === "absolute"
            ? `${path.join(config, "link")}/../pending-baseline.json`
            : "config/link/../pending-baseline.json",
          baseline,
        );
        expect(
          await reportPathsAlias(
            baseline,
            path.join(raw, "pending-baseline.json"),
          ),
        ).toBe(true);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  );
});
