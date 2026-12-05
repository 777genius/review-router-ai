import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { preloadNodeOptions } from "./action-fixture";
import { requireRelayDatabaseUrl } from "./database-safety.ts";

describe("relay fixture target and process boundaries", () => {
  it.each(["review_router_relay_test", "review_router_relay_ci_test"])(
    "accepts only its dedicated %s database",
    (database) => {
      const url = `postgresql://fixture:disposable@127.0.0.1:5432/${database}`;
      expect(requireRelayDatabaseUrl(url, url).href).toBe(url);
    },
  );

  it("fails closed when the global database target is not configured", () => {
    const previous = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      expect(() =>
        requireRelayDatabaseUrl(
          "postgresql://fixture:disposable@127.0.0.1:5432/review_router_relay_test",
        ),
      ).toThrow("relay_load_requires_the_local_disposable_test_database");
    } finally {
      if (previous === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previous;
    }
  });

  it.each([
    "postgresql://127.0.0.1/review_router_other_test",
    "postgresql://127.0.0.1/postgres",
    "postgresql://example.invalid/review_router_relay_test",
    "https://127.0.0.1/review_router_relay_test",
    "postgresql://127.0.0.1/review_router_relay_test?schema=other",
    "postgresql://127.0.0.1/review_router_relay_test#other",
    "postgresql://127.0.0.1/review_router_relay_test/other",
    "not a URL with secret content",
  ])("rejects an unsafe or ambiguous target without disclosing it", (url) => {
    expect(() => requireRelayDatabaseUrl(url, "")).toThrow(
      "relay_load_requires_the_local_disposable_test_database",
    );
  });

  it("rejects a conflicting global target", () => {
    expect(() =>
      requireRelayDatabaseUrl(
        "postgresql://localhost/review_router_relay_test",
        "postgresql://localhost/review_router_relay_ci_test",
      ),
    ).toThrow("relay_load_requires_the_local_disposable_test_database");
  });

  it("preserves quoted preload paths in the Action and inherited child Node options", async () => {
    await mkdir("tmp/review-relay-scalability", { recursive: true });
    const directory = await mkdtemp(
      path.resolve("tmp/review-relay-scalability/preload "),
    );
    try {
      const preload = path.join(
        directory,
        'with "quotes" and \\ backslash.cjs',
      );
      await writeFile(preload, "globalThis.fixturePreloaded = true;\n");
      const output = execFileSync(
        process.execPath,
        [
          "-e",
          `
        if (!globalThis.fixturePreloaded) process.exit(1);
        const result = require('node:child_process').spawnSync(process.execPath,
          ['-e', 'if (!globalThis.fixturePreloaded) process.exit(2)']);
        if (result.status !== 0) process.exit(3);
        process.stdout.write('both preloaded');
      `,
        ],
        {
          env: { ...process.env, NODE_OPTIONS: preloadNodeOptions(preload) },
          encoding: "utf8",
          timeout: 5_000,
        },
      );
      expect(output).toBe("both preloaded");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
