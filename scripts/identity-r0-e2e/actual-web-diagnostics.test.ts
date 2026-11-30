import { describe, expect, it } from "vitest";
import { actualWebFailure } from "./src/actual-web-evidence.ts";
import { actualHostScope, isInactiveThresholdDisabled } from "./src/config.ts";
import { priorActualHostCaseCount } from "./src/joint-state.ts";

describe("actual host qualification scope", () => {
  it("keeps the exact Identity profile as the default", () => {
    expect(priorActualHostCaseCount(actualHostScope("identity"))).toBe(27);
    expect(actualHostScope(undefined)).toBe("identity");
  });

  it("rejects unknown or empty scope instead of silently omitting cases", () => {
    expect(() => actualHostScope("")).toThrow();
    expect(() => actualHostScope("unknown")).toThrow();
    expect(() => actualHostScope("identity-and-gitlab")).toThrow();
  });
});

describe("lifecycle durable configuration", () => {
  it("admits only zero or absent durable inactivity thresholds", () => {
    for (const value of [undefined, 0])
      expect(isInactiveThresholdDisabled(value)).toBe(true);
    for (const value of [null, 1, -1, "0", false])
      expect(isInactiveThresholdDisabled(value)).toBe(false);
  });
});

describe("actual Web public failure evidence", () => {
  it("retains the primary owned location through cleanup aggregation without private error material", () => {
    const primary = new Error("secret-token-and-private-url");
    primary.stack =
      "Error: secret-token-and-private-url\n" +
      "    at ready (/checkout/scripts/identity-r0-e2e/src/process.ts:171:5)\n" +
      "    at unknown (/private/secret-token.ts:7:9)";
    const wrapped = new Error("actual_web_environment_identity-readiness", {
      cause: primary,
    });
    const cleanup = new Error("actual_web_database_clients_remain");
    const report = actualWebFailure(
      "full-schema-and-authority",
      new AggregateError([wrapped, cleanup], "actual_web_environment_failed"),
    );
    expect(report.code).toBe("environment-and-cleanup-failed");
    expect(report.causes?.[0]?.code).toBe("environment-identity-readiness");
    expect(report.causes?.[0]?.causes?.[0]?.frames).toEqual([
      { file: "process.ts", line: 171, column: 5 },
    ]);
    expect(report.causes?.[1]?.code).toBe("database-clients-remained");
    expect(JSON.stringify(report)).not.toMatch(
      /secret-token|private-url|checkout/,
    );
  });

  it("bounds cyclic and excessive causes without serializing unknown values", () => {
    const cycle = new Error("not-public");
    cycle.cause = cycle;
    const report = actualWebFailure(
      "cleanup",
      new AggregateError(
        [
          cycle,
          { token: "never-public" },
          ...Array.from({ length: 10 }, () => new Error("hidden")),
        ],
        "unrecognized-message",
      ),
    );
    expect(report.causesTruncated).toBe(true);
    expect(report.causes).toHaveLength(4);
    expect(report.causes?.[0]?.causes?.[0]?.causesTruncated).toBe(true);
    expect(JSON.stringify(report)).not.toMatch(
      /not-public|never-public|hidden|unrecognized/,
    );
  });
});
