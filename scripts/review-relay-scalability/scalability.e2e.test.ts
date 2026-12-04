import { afterAll, it } from "vitest";
import { createSettledLoadCaseRunner } from "./case-settlement";

if (process.env.REVIEW_ROUTER_RELAY_SCALABILITY_E2E === "1") {
  const { relayLoadCases, runScalabilityCase } = await import("./runner");
  const caseRunner = createSettledLoadCaseRunner();
  afterAll(() => caseRunner.settle());
  for (const selected of relayLoadCases)
    it(
      selected.name,
      ({ signal }) => {
        const retryDeadlineAtMs = performance.now() + selected.timeoutMs;
        return caseRunner.run(signal, () =>
          runScalabilityCase(selected.reviews, "vitest", retryDeadlineAtMs),
        );
      },
      selected.timeoutMs,
    );
} else it.skip("relay scalability requires explicit opt-in", () => {});
