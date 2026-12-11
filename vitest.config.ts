import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      // The Next server loads this leaf as emitted JavaScript (dist only, see
      // apps/web/next.config.ts). Unit tests run without building packages, so
      // resolve the same checked-in source; tests mock it where they need to.
      "@reviewrouter/features-auth/native/central-session-runtime":
        fileURLToPath(
          new URL(
            "./packages/features/auth/src/native/central-session-runtime.ts",
            import.meta.url,
          ),
        ),
    },
  },
  test: {
    include: [
      "apps/**/*.test.ts",
      "apps/**/*.test.tsx",
      "packages/**/*.test.ts",
      "packages/**/*.test.tsx",
      "scripts/**/*.test.ts",
      "scripts/**/*.test.mts",
      "spikes/**/*.test.ts",
    ],
    exclude: [
      ...configDefaults.exclude,
      // Qualified separately through the disposable node:test entrypoint.
      "scripts/local-checks/lint-format-safety.test.ts",
      "scripts/hindsight-e2e/**/*.test.ts",
      // Run by node:test with the optional Identity fixture dependencies.
      "scripts/identity-r0-e2e/integration-transport.test.ts",
      // Executed by node:test after Vitest in the root test command.
      "scripts/conversation-evals/eval-risk.test.ts",
      "scripts/conversation-evals/memory-quality-gate.test.ts",
      // Run by node:test inside the real self-hosted acceptance entrypoint.
      "scripts/self-hosted-e2e/native-memory-install.test.ts",
      "scripts/self-hosted-e2e/settle-memory-command.test.ts",
      "scripts/self-hosted-e2e/disposable-temp-cleanup.test.ts",
      "scripts/self-hosted-e2e/runner-lifecycle.test.ts",
      "scripts/self-hosted-e2e/network-isolation.test.ts",
      ...(process.env.REVIEW_ROUTER_RUN_HOSTED_POOL_POSTGRES_E2E === "1"
        ? []
        : ["scripts/hosted-pool-e2e/hosted-pool-postgres.e2e.test.ts"]),
      ...(process.env.REVIEW_ROUTER_HOSTED_POOL_MIGRATION_DATABASE_URL
        ? []
        : ["scripts/hosted-pool-e2e/hosted-pool-migration-rehearsal.test.ts"]),
    ],
    environment: "node",
    globals: false,
    testTimeout: 20_000,
    coverage: {
      provider: "v8",
      reportsDirectory: "./coverage",
    },
  },
});
