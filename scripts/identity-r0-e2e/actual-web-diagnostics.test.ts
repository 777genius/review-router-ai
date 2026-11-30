import { describe, expect, it } from "vitest";
import { actualWebCases } from "./src/actual-web-browser.ts";
import { ordinaryLifecycleCases } from "./src/lifecycle-fixture.ts";
import { priorActualHostCaseCount } from "./src/joint-state.ts";

describe("Identity actual-host delivery profile", () => {
  it("keeps the fixed Identity, worker lifecycle and shared SSO case counts", () => {
    expect(actualWebCases).toHaveLength(19);
    expect(ordinaryLifecycleCases).toHaveLength(7);
    expect(priorActualHostCaseCount("identity")).toBe(27);
  });
});
