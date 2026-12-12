import { join, relative } from "node:path";
import { installLowMemoryNextConfig } from "../../lib/next-browser-test-compiler.ts";
import { assertExplicitTestDatabaseUrl } from "./cli.ts";

if (process.env.NODE_ENV !== "development") {
  throw new Error(
    "accounts_reference_e2e_low_memory_webpack_requires_development",
  );
}
assertExplicitTestDatabaseUrl(process.env.DATABASE_URL ?? "");

installLowMemoryNextConfig({
  // Only the runner that restores generated Next metadata owns this override.
  ...(process.env.REVIEW_ROUTER_E2E_ISOLATE_NEXT_OUTPUT === "1" &&
  process.env.TMPDIR
    ? { distDir: relative(process.cwd(), join(process.env.TMPDIR, "next")) }
    : {}),
  onApplied(isServer) {
    console.log(
      "Accounts E2E compiler profile applied",
      JSON.stringify({
        profile: "low-memory-webpack",
        target: isServer ? "server" : "client",
        pid: process.pid,
        cache: false,
        debuggerSourceMaps: false,
        webpackMemoryOptimizations: true,
      }),
    );
  },
});
