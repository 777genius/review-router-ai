import { declareModule } from "@get-modular/assembly";
import { GitHubHost } from "@pr-monitor/github/module";

export const prMonitorHostDeclaration = declareModule({
  moduleId: "reviewrouter/pr-monitor/host",
  implementationId: "reviewrouter/pr-monitor/host/default",
  owner: { authority: "reviewrouter", path: ["pr-monitor"] },
  provides: [GitHubHost.provide()],
  slots: [],
});
