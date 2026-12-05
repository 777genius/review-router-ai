import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const workflowPath = ".github/workflows/review-relay-scalability.yml";

describe("review relay workflow concurrency boundaries", () => {
  it("isolates smoke and capacity concurrency while cancelling superseded runs per PR", async () => {
    const source = await readFile(workflowPath, "utf8");

    expect(source).not.toMatch(/^concurrency:\s*$/mu);
    expect(source).toContain(
      "group: review-relay-scalability-smoke-${{ github.event.pull_request.number || github.ref }}",
    );
    expect(source).toContain(
      "group: review-relay-scalability-capacity-${{ github.event.pull_request.number || github.ref }}",
    );
    expect(source.match(/cancel-in-progress: true/g)).toHaveLength(2);
  });

  it("runs capacity on the capacity-label event, not on unrelated label events", async () => {
    const source = await readFile(workflowPath, "utf8");
    const capacity = source.slice(source.indexOf("  capacity:"));

    expect(capacity).toContain(
      "github.event.action != 'labeled' || github.event.label.name == 'ci:relay-capacity'",
    );
    expect(capacity).toContain(
      "contains(github.event.pull_request.labels.*.name, 'ci:relay-capacity')",
    );
  });

  it("keeps the hosted-runner label event scoped to smoke routing", async () => {
    const source = await readFile(workflowPath, "utf8");
    const smoke = source.slice(
      source.indexOf("  smoke:"),
      source.indexOf("  capacity:"),
    );

    expect(smoke).toContain("github.event.label.name == 'ci:github-hosted'");
    expect(smoke).toContain("github.event.label.name == 'ci:relay-capacity'");
  });
});
