import { join, relative, resolve } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { install } = vi.hoisted(() => ({ install: vi.fn() }));
vi.mock("./lib/next-browser-test-compiler.ts", () => ({
  installLowMemoryNextConfig: install,
}));

const databaseUrl =
  "postgresql://fixture:password@127.0.0.1:5432/review_router_accounts_reference_e2e_test?schema=public";

beforeEach(() => {
  vi.resetModules();
  install.mockClear();
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("DATABASE_URL", databaseUrl);
  vi.stubEnv("TMPDIR", "");
  vi.stubEnv("REVIEW_ROUTER_E2E_ISOLATE_NEXT_OUTPUT", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

it("installs the shared compiler policy only for the disposable development fixture", async () => {
  await import("./accounts-reference-e2e/src/low-memory-webpack.ts");
  expect(install).toHaveBeenCalledOnce();
  expect(install).toHaveBeenCalledWith({ onApplied: expect.any(Function) });
});

it("keeps the default Next output unless the owning runner opts in", async () => {
  vi.stubEnv("TMPDIR", resolve("tmp", "TEST-fixture", "app-tmp"));
  await import("./accounts-reference-e2e/src/low-memory-webpack.ts");
  expect(install).toHaveBeenCalledWith({ onApplied: expect.any(Function) });
});

it("keeps Next output in the fixture's owned temporary directory", async () => {
  const directory = resolve("tmp", "TEST-fixture", "app-tmp");
  vi.stubEnv("TMPDIR", directory);
  vi.stubEnv("REVIEW_ROUTER_E2E_ISOLATE_NEXT_OUTPUT", "1");
  await import("./accounts-reference-e2e/src/low-memory-webpack.ts");
  expect(install).toHaveBeenCalledWith({
    distDir: relative(process.cwd(), join(directory, "next")),
    onApplied: expect.any(Function),
  });
});

it("rejects production before installing a compiler override", async () => {
  vi.stubEnv("NODE_ENV", "production");
  await expect(
    import("./accounts-reference-e2e/src/low-memory-webpack.ts"),
  ).rejects.toThrow(
    "accounts_reference_e2e_low_memory_webpack_requires_development",
  );
  expect(install).not.toHaveBeenCalled();
});

it.each([
  ["", "accounts_reference_e2e_test_database_url_invalid"],
  [
    databaseUrl.replace("127.0.0.1", "database.example.com"),
    "accounts_reference_e2e_test_database_url_must_be_loopback",
  ],
  [
    databaseUrl.replace("review_router_accounts_reference_e2e_test", "other"),
    "accounts_reference_e2e_test_database_name_must_be_review_router_accounts_reference_e2e_test",
  ],
])("rejects a database outside the owned fixture: %s", async (url, error) => {
  vi.stubEnv("DATABASE_URL", url);
  await expect(
    import("./accounts-reference-e2e/src/low-memory-webpack.ts"),
  ).rejects.toThrow(error);
  expect(install).not.toHaveBeenCalled();
});
