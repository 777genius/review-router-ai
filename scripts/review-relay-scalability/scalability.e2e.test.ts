import { it } from "vitest";

if (process.env.REVIEW_ROUTER_RELAY_SCALABILITY_E2E === "1") {
  const { relayLoadCases, runScalabilityCase } = await import("./runner");
  for (const selected of relayLoadCases)
    it(
      selected.name,
      () =>
        runScalabilityCase(
          selected.reviews,
          "vitest",
          performance.now() + selected.timeoutMs,
        ),
      selected.timeoutMs,
    );
} else it.skip("relay scalability requires explicit opt-in", () => {});
