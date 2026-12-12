import {
  createGitHubAppInstallationOctokit,
  getDashboardSignedInActor,
} from "../../../workspace-access/server";
import { loadDashboardRepository } from "../../../repository/server";
import { getPrisma } from "../../../../platform/database/prisma";
import type { PrMonitorHost } from "./monitor/host";
import { PrMonitorAccessError } from "./monitor/errors";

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
