import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const exec = promisify(execFile);
const cli = path.resolve("scripts/review-relay-scalability/run.ts");
const originalBytes = Buffer.from('{"preserved":"baseline-or-case"}\n');

async function fixture() {
  await mkdir("tmp", { recursive: true });
  const root = await mkdtemp(path.resolve("tmp/relay-cli-safety-"));
  const raw = path.join(root, "tmp/review-relay-scalability");
  const inputs = path.join(root, "custom-inputs");
  await Promise.all([mkdir(raw, { recursive: true }), mkdir(inputs)]);
  const batch = path.join(inputs, "measured-batch.json");
  const single = path.join(inputs, "measured-single.json");
  await Promise.all([
    writeFile(batch, originalBytes),
    writeFile(single, originalBytes),
  ]);
  return {
    root,
    raw,
    batch,
    single,
    close: () => rm(root, { recursive: true, force: true }),
    run: async (
      output: string,
      environment: Partial<NodeJS.ProcessEnv> = {},
    ) => {
      const env: NodeJS.ProcessEnv = { ...process.env };
      for (const name of Object.keys(env))
        if (name.startsWith("REVIEW_ROUTER_RELAY_")) delete env[name];
      Object.assign(env, {
        DATABASE_URL: "",
        REVIEW_ROUTER_TEST_DATABASE_URL: "",
        REVIEW_ROUTER_ACTION_SOURCE_DIR: "",
        REVIEW_ROUTER_SKIP_ENV_FILE: "1",
        REVIEW_ROUTER_RELAY_SCALABILITY_E2E: "1",
        ...environment,
      });
      try {
        const result = await exec(
          process.execPath,
          ["--import", "tsx", cli, output],
          {
            cwd: root,
            env,
            encoding: "utf8",
            timeout: 10_000,
          },
        );
        return { code: 0, stderr: result.stderr };
      } catch (error) {
        const result = error as { code?: unknown; stderr?: unknown };
        if (
          typeof result.code !== "number" ||
          typeof result.stderr !== "string"
        )
          throw error;
        return { code: result.code, stderr: result.stderr };
      }
    },
  };
}

describe("relay CLI preserves input and case report files", () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeEach(async () => {
    f = await fixture();
  });
  afterEach(async () => {
    await f?.close();
  });

  it("rejects its custom batch baseline outside the raw report directory before setup writes", async () => {
    const result = await f.run(f.batch, {
      REVIEW_ROUTER_RELAY_LOAD_MODE: "steady",
      REVIEW_ROUTER_RELAY_BASELINE_REPORT: f.batch,
    });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(
      "relay_load_status_conflicts_with_baseline_report",
    );
    expect(await readFile(f.batch)).toEqual(originalBytes);
  });

  it("rejects an alias of an explicit single baseline in overload mode", async () => {
    const output = path.join(f.root, "status.json");
    await symlink(f.single, output);
    const result = await f.run(output, {
      REVIEW_ROUTER_RELAY_LOAD_MODE: "overload",
      REVIEW_ROUTER_RELAY_BASELINE_REPORT: f.batch,
      REVIEW_ROUTER_RELAY_SINGLE_REPORT: f.single,
    });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(
      "relay_load_status_conflicts_with_baseline_report",
    );
    expect(await readFile(f.single)).toEqual(originalBytes);
    expect(await readFile(f.batch)).toEqual(originalBytes);
  });

  it("protects the effective default single beside a custom batch baseline", async () => {
    const single = path.join(path.dirname(f.batch), "short-1.json");
    await writeFile(single, originalBytes);
    const result = await f.run(single, {
      REVIEW_ROUTER_RELAY_LOAD_MODE: "steady",
      REVIEW_ROUTER_RELAY_BASELINE_REPORT: f.batch,
    });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(
      "relay_load_status_conflicts_with_baseline_report",
    );
    expect(await readFile(single)).toEqual(originalBytes);
  });

  it.each(["batch", "single"] as const)(
    "preserves a %s baseline reached through a symlink followed by parent traversal",
    async (kind) => {
      const protectedFile = kind === "batch" ? f.batch : f.single;
      const config = path.join(f.root, "config");
      const child = path.join(path.dirname(protectedFile), "child");
      await Promise.all([mkdir(config), mkdir(child)]);
      await symlink(child, path.join(config, "link"), "dir");
      // Keep the traversal intact so the filesystem follows the link first.
      const baseline = `${path.join(config, "link")}/../${path.basename(protectedFile)}`;
      const result = await f.run(protectedFile, {
        REVIEW_ROUTER_RELAY_LOAD_MODE: "steady",
        REVIEW_ROUTER_RELAY_BASELINE_REPORT:
          kind === "batch" ? baseline : f.batch,
        REVIEW_ROUTER_RELAY_SINGLE_REPORT:
          kind === "single" ? baseline : f.single,
      });
      expect(result.code).toBe(1);
      expect(result.stderr).toContain(
        "relay_load_status_conflicts_with_baseline_report",
      );
      expect(await readFile(f.batch)).toEqual(originalBytes);
      expect(await readFile(f.single)).toEqual(originalBytes);
    },
  );

  it.each(["case", "baseline"] as const)(
    "rejects a hardlink to an existing %s report with a different canonical path",
    async (kind) => {
      const protectedFile =
        kind === "case" ? path.join(f.raw, "short-6.json") : f.batch;
      await writeFile(protectedFile, originalBytes);
      const output = path.join(f.root, "different-status-name.json");
      await link(protectedFile, output);
      const result = await f.run(
        output,
        kind === "case"
          ? {}
          : {
              REVIEW_ROUTER_RELAY_LOAD_MODE: "steady",
              REVIEW_ROUTER_RELAY_BASELINE_REPORT: f.batch,
            },
      );
      expect(result.code).toBe(1);
      expect(result.stderr).toContain(
        `relay_load_status_conflicts_with_${kind === "case" ? "case" : "baseline"}_report`,
      );
      expect(await readFile(protectedFile)).toEqual(originalBytes);
      expect(await readFile(output)).toEqual(originalBytes);
    },
  );

  it.each(["case", "baseline"] as const)(
    "preserves a dangling %s link target without creating a status file there",
    async (kind) => {
      const output = path.join(f.root, "not-created.json");
      const protectedLink =
        kind === "case"
          ? path.join(f.raw, "short-6.json")
          : path.join(path.dirname(f.batch), "missing-baseline.json");
      await symlink(output, protectedLink);
      const result = await f.run(
        output,
        kind === "case"
          ? {}
          : {
              REVIEW_ROUTER_RELAY_LOAD_MODE: "steady",
              REVIEW_ROUTER_RELAY_BASELINE_REPORT: protectedLink,
            },
      );
      expect(result.code).toBe(1);
      expect(result.stderr).toContain(
        `relay_load_status_conflicts_with_${kind === "case" ? "case" : "baseline"}_report`,
      );
      expect(existsSync(output)).toBe(false);
    },
  );

  it.each(["absolute", "relative"] as const)(
    "preserves a dangling baseline whose %s target contains symlink traversal",
    async (kind) => {
      const config = path.join(f.root, "config");
      const child = path.join(path.dirname(f.batch), "child");
      await Promise.all([mkdir(config), mkdir(child)]);
      await symlink(child, path.join(config, "link"), "dir");
      const output = path.join(path.dirname(f.batch), "pending-baseline.json");
      const baseline = path.join(f.root, "baseline-link.json");
      await symlink(
        kind === "absolute"
          ? `${path.join(config, "link")}/../pending-baseline.json`
          : "config/link/../pending-baseline.json",
        baseline,
      );
      const result = await f.run(output, {
        REVIEW_ROUTER_RELAY_LOAD_MODE: "steady",
        REVIEW_ROUTER_RELAY_BASELINE_REPORT: baseline,
      });
      expect(result.code).toBe(1);
      expect(result.stderr).toContain(
        "relay_load_status_conflicts_with_baseline_report",
      );
      expect(existsSync(output)).toBe(false);
      expect(await readFile(f.batch)).toEqual(originalBytes);
    },
  );

  it("rejects a reserved not-yet-created case report name", async () => {
    const output = path.join(f.raw, "parallel-1.json");
    const result = await f.run(output);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(
      "relay_load_status_conflicts_with_case_report",
    );
    expect(existsSync(output)).toBe(false);
  });

  it("allows a distinct status file with equal old contents without altering either baseline", async () => {
    const output = path.join(f.root, "status.json");
    await writeFile(output, originalBytes);
    const result = await f.run(output, {
      REVIEW_ROUTER_RELAY_LOAD_MODE: "steady",
      REVIEW_ROUTER_RELAY_BASELINE_REPORT: f.batch,
      REVIEW_ROUTER_RELAY_SINGLE_REPORT: f.single,
    });
    expect(result.code).toBe(1);
    expect(result.stderr).not.toContain("relay_load_status_conflicts");
    expect(JSON.parse(await readFile(output, "utf8"))).toMatchObject({
      success: false,
      numTotalTests: 0,
      setupError: {
        message: "relay_load_database_and_compiled_action_required",
      },
    });
    expect(await readFile(f.batch)).toEqual(originalBytes);
    expect(await readFile(f.single)).toEqual(originalBytes);
  });
});
