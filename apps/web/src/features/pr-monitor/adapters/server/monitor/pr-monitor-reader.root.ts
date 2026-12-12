import { assemblyFor, type Assembly } from "@get-modular/assembly";
import {
  GitHubHost,
  githubGroup,
  githubModule,
  type GitHubCapabilities,
} from "@pr-monitor/github/module";
import type { GitHubTransport } from "@pr-monitor/github";
import { prMonitorHostInput } from "./pr-monitor-host.inputs.ts";

export const prMonitorModules = [githubGroup] as const;
export function composePrMonitorReader(api: Assembly<GitHubCapabilities>) {
  return api.prepare({
    profileId: "reviewrouter/pr-monitor",
    modules: prMonitorModules,
    roots: { reader: githubModule },
    inputs: { host: prMonitorHostInput },
  });
}

export async function createPrMonitorReader(transport: GitHubTransport) {
  const preparation =
    await composePrMonitorReader(assemblyFor<GitHubCapabilities>());
  if (preparation.status !== "prepared")
    throw new Error("PR Monitor composition unavailable");
  const outcome = await preparation.prepared.run({
    inputs: {
      host: {
        [GitHubHost.id]: { transport, maxPages: 1, maxRuns: 2, maxAttempts: 2 },
      },
    },
  });
  if (outcome.status !== "succeeded")
    throw new Error("PR Monitor composition unavailable");
  return outcome.roots.reader;
}
