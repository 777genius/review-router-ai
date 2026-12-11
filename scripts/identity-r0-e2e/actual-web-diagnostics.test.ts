import { describe, expect, it } from "vitest";
import {
  actualWebFailure,
  classifyServerNetworkOwner,
  classifyServerNetworkTarget,
  parseServerNetworkEvidence,
} from "./src/actual-web-evidence.ts";
import { actualHostScope, isInactiveThresholdDisabled } from "./src/config.ts";
import { priorActualHostCaseCount } from "./src/joint-state.ts";
import {
  offlineCatalogTarget,
  parseOfflineCatalogReceipts,
} from "../provider-setup-visual/identity-public-catalog-fixture.ts";

describe("actual host qualification scope", () => {
  it("keeps the exact Identity profile as the default", () => {
    expect(priorActualHostCaseCount(actualHostScope("identity"))).toBe(26);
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

describe("actual Web server network evidence", () => {
  it("classifies only fixed destinations and owner families without private data", () => {
    expect(classifyServerNetworkTarget("api.github.com")).toBe("github-api");
    expect(classifyServerNetworkTarget("registry.npmjs.org", true)).toBe(
      "next-version-probe",
    );
    expect(classifyServerNetworkTarget("localhost:18184")).toBe(
      "loopback-authority",
    );
    expect(classifyServerNetworkTarget("private.example.test")).toBe(
      "other-external",
    );
    expect(
      classifyServerNetworkOwner(
        "Error: PRIVATE\n    at call (/repo/node_modules/openid-client/lib/client.js:1:2)",
      ),
    ).toBe("openid-client");
    expect(classifyServerNetworkOwner("Error: PRIVATE")).toBe("other");
  });

  it("retains a bounded first violation and rejects malformed private records", () => {
    expect(parseServerNetworkEvidence("")).toEqual({
      attempts: 0,
      first: null,
    });
    const record = {
      kind: "external-request",
      transport: "http",
      target: "github-api",
      owner: "octokit",
    };
    const line = JSON.stringify(record) + "\n";
    expect(parseServerNetworkEvidence(line + line)).toEqual({
      attempts: 2,
      first: record,
    });
    for (const raw of [
      line.trimEnd(),
      JSON.stringify({ ...record, url: "PRIVATE" }) + "\n",
      JSON.stringify({ ...record, target: "PRIVATE" }) + "\n",
      JSON.stringify({ ...record, kind: "next-development-probe" }) + "\n",
      "x".repeat(65_537),
    ])
      expect(() => parseServerNetworkEvidence(raw)).toThrow(
        "actual_web_server_network_log_invalid",
      );
    expect(
      actualWebFailure(
        "server-network-final",
        new Error("actual_web_server_network_violation"),
      ).code,
    ).toBe("server-network-violation");
  });
});

describe("actual Web offline public catalog", () => {
  it("matches only the exact credential-free public reads", () => {
    const url = "https://models.dev/api.json";
    const init = {
      headers: {
        accept: "application/json",
        "user-agent": "ReviewRouter public-model-catalog/1.0",
      },
      credentials: "omit",
      redirect: "error",
    } as const;
    expect(offlineCatalogTarget(url, init)).toBe("models-dev");
    expect(
      offlineCatalogTarget("https://openrouter.ai/api/v1/models", init),
    ).toBe("openrouter");
    for (const invalid of [
      { ...init, method: "POST" },
      { ...init, body: "private" },
      { ...init, credentials: "include" },
      { ...init, redirect: "follow" },
      { ...init, headers: { ...init.headers, authorization: "private" } },
      { ...init, headers: { ...init.headers, cookie: "private" } },
    ] as const)
      expect(offlineCatalogTarget(url, invalid)).toBeNull();
    expect(offlineCatalogTarget(url + "?secret=private", init)).toBeNull();
    expect(offlineCatalogTarget("https://models.dev/other", init)).toBeNull();
    expect(offlineCatalogTarget(new Request(url), init)).toBeNull();
    expect(offlineCatalogTarget(url)).toBeNull();
  });

  it("keeps fixture receipts separate and rejects unknown receipt material", () => {
    expect(parseOfflineCatalogReceipts("models-dev\nopenrouter\n")).toEqual({
      "models-dev": 1,
      openrouter: 1,
    });
    expect(parseOfflineCatalogReceipts("")).toEqual({
      "models-dev": 0,
      openrouter: 0,
    });
    expect(() => parseOfflineCatalogReceipts("private\n")).toThrow();
    expect(() => parseOfflineCatalogReceipts("openrouter")).toThrow();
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
