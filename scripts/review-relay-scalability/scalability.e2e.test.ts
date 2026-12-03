import { it } from "vitest";
import { relayLoadCases, relayLoadEnabled, runScalabilityCase } from "./runner";

for (const selected of relayLoadCases) {
  (relayLoadEnabled ? it : it.skip)(
    selected.name,
    () => runScalabilityCase(selected.reviews, "vitest"),
    selected.timeoutMs,
  );
}
