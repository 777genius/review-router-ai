import {
  createGitHubAppInstallationOctokit,
  getDashboardSignedInActor,
} from "./dashboard-mutations";
import { loadDashboardRepository } from "./dashboard-repository-guards";
import { getPrisma } from "./prisma";
import type { PrMonitorHost } from "./pr-monitor/adapters/host";

/** Existing framework callbacks only; feature policy remains inside pr-monitor. */
export const prMonitorHost = {
  getPrisma,
  getSignedInActor: getDashboardSignedInActor,
  loadRepository: loadDashboardRepository,
  createInstallationOctokit: createGitHubAppInstallationOctokit,
} satisfies PrMonitorHost;
