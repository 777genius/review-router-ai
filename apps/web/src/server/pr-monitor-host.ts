import {
  createGitHubAppInstallationOctokit,
  getDashboardSignedInActor,
} from "./dashboard-mutations";
import { loadDashboardRepository } from "./dashboard-repository-guards";
import { getPrisma } from "./prisma";
import type { PrMonitorHost } from "./pr-monitor/adapters/host";
import { PrMonitorAccessError } from "./pr-monitor/adapters/errors";

/** Existing framework callbacks only; feature policy remains inside pr-monitor. */
export const prMonitorHost = {
  getPrisma,
  async getSignedInActor(options) {
    try {
      const actor = await getDashboardSignedInActor(options);
      if (actor === null) return null;
      const principal = actor.localPrincipal;
      return {
        ...actor,
        ...(principal
          ? {
              authorityKey: JSON.stringify([
                principal.sessionId,
                principal.nativeIdentity?.instance,
                principal.centralBinding?.bindingId,
                principal.centralBinding?.bindingRevision,
                principal.centralBinding?.accountRevision,
                principal.centralBinding?.securityEpoch,
                principal.centralBinding?.attachmentGeneration,
              ]),
            }
          : {}),
      };
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === "dashboard_session_changed"
      )
        throw new PrMonitorAccessError(403);
      throw error;
    }
  },
  loadRepository: loadDashboardRepository,
  createInstallationOctokit: createGitHubAppInstallationOctokit,
} satisfies PrMonitorHost;
