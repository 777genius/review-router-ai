import { input } from "@get-modular/assembly";
import type { GitHubCapabilities } from "@pr-monitor/github/module";
import { prMonitorHostDeclaration } from "./pr-monitor-host.declaration.js";

export const prMonitorHostInput = input<GitHubCapabilities>()(
  prMonitorHostDeclaration,
);
