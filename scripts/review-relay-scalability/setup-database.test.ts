import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  migrate: vi.fn(),
  end: vi.fn(),
}));
vi.mock("pg", () => ({
  default: {
    Client: class {
      async connect() {}
      query(sql: string) {
        return mocks.query(sql);
      }
      end() {
        return mocks.end();
      }
    },
  },
}));
vi.mock("node:child_process", () => ({ spawnSync: mocks.migrate }));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("relay database setup preflight", () => {
  it.each(["nonempty", "changed authority"])(
    "rejects %s before creating databases or cluster roles",
    async (reason) => {
      vi.resetModules();
      const url =
        "postgresql://fixture:disposable@127.0.0.1/review_router_relay_test";
      vi.stubEnv("REVIEW_ROUTER_TEST_DATABASE_URL", url);
      vi.stubEnv("DATABASE_URL", url);
      mocks.query.mockResolvedValue({
        rows: [
          {
            admin: true,
            version: 170010,
            empty: reason !== "nonempty",
            fresh_authority: reason !== "changed authority",
            no_release_pair: true,
          },
        ],
      });
      await expect(vi.importActual("./setup-database.mjs")).rejects.toThrow(
        "relay_setup_requires_a_fresh_disposable_pg17_cluster",
      );
      expect(mocks.query).toHaveBeenCalledOnce();
      const sql = mocks.query.mock.calls[0]![0] as string;
      expect(sql).toMatch(/FROM pg_proc/);
      expect(sql).toMatch(/FROM pg_type/);
      expect(sql).toMatch(/FROM pg_default_acl/);
      expect(sql).not.toMatch(/CREATE DATABASE|CREATE ROLE/);
      expect(mocks.migrate).not.toHaveBeenCalled();
      expect(mocks.end).toHaveBeenCalledOnce();
    },
  );
});
