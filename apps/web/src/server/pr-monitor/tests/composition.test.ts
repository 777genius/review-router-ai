import { describe, expect, it } from "vitest";
import { assemblyFor, entriesOf } from "@get-modular/assembly";
import type { GitHubCapabilities } from "@pr-monitor/github/module";
import { checkWiring } from "@get-modular/conformance";
import {
  composePrMonitorReader,
  createPrMonitorReader,
  prMonitorModules,
} from "../composition/pr-monitor-reader.root.js";
import { prMonitorHostInput } from "../composition/pr-monitor-host.inputs.js";

describe("Review Router consumes the packaged PR Monitor composition", () => {
  it("prepares the actual public group with the existing host input", async () => {
    const prepared =
      await composePrMonitorReader(assemblyFor<GitHubCapabilities>());
    expect(prepared.status).toBe("prepared");
    if (prepared.status !== "prepared") throw new Error("invalid composition");
    checkWiring(
      prepared.composition,
      [
        {
          providers: {
            "pr-monitor/github/host": "reviewrouter/pr-monitor/host/default",
            "pr-monitor/github/reader": "pr-monitor/github/reader/default",
          },
          roots: ["pr-monitor/github/reader/default"],
        },
      ],
      {
        declarations: [
          ...entriesOf(prMonitorModules).map((entry) => entry.declaration),
          prMonitorHostInput.declaration,
        ],
      },
    );
    // Actual host inputs remain borrowed and are supplied on each run.
    const reader = await createPrMonitorReader(async () => ({
      status: 200,
      headers: {},
      body: [],
    }));
    expect(
      await reader.list({
        repository: { provider: "github", owner: "example", repo: "project" },
      }),
    ).toMatchObject({ ok: true, value: { items: [] } });
  });
});
