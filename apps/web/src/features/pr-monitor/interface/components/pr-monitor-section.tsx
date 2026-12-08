import { randomUUID } from "node:crypto";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { PrMonitorRetry } from "./pr-monitor-retry";
import { PrMonitorView } from "./pr-monitor-view";
import { parsePrMonitorPullRequestNumber } from "../../domain/limits";
import { prMonitorHost } from "../../adapters/server/pr-monitor-host";
import {
  loadPrMonitorBootstrap,
  prMonitorErrorStatus,
} from "../../adapters/server/root";
import {
  dashboardPathFromSearchParams,
  readDashboardSearchParam,
} from "../../../dashboard-navigation/public";

export async function PrMonitorSection({
  workspaceId,
  params,
}: {
  readonly workspaceId: string;
  readonly params: Record<string, string | string[] | undefined>;
}) {
  try {
    const initial = await loadPrMonitorBootstrap(
      prMonitorHost,
      workspaceId,
      readDashboardSearchParam(params.repositoryId) || undefined,
    );
    const rawNumber = readDashboardSearchParam(params.prNumber);
    const number = parsePrMonitorPullRequestNumber(rawNumber);
    return (
      <PrMonitorView
        {...initial}
        seedId={randomUUID()}
        now={new Date().toISOString()}
        initialNumber={number}
      />
    );
  } catch (error) {
    unstable_rethrow(error);
    const status = prMonitorErrorStatus(error);
    return (
      <section id="dashboard-section-content" aria-label="Pull requests">
        <h1 className="text-2xl font-semibold">Pull requests</h1>
        <p
          role="alert"
          className="my-6 text-sm leading-7 text-[color:var(--rr-color-text-muted)]"
        >
          {status === 401
            ? "Sign in to view your pull requests."
            : status === 403
              ? "The selected repository or workspace is no longer available to this connection."
              : status === 400
                ? "Choose an available GitHub repository in this workspace."
                : "Pull requests could not be loaded. Try again in a moment."}
        </p>
        {status === 400 || status === 403 ? (
          <Link
            href={dashboardPathFromSearchParams(
              {
                ...params,
                workspace:
                  readDashboardSearchParam(params.workspace) || workspaceId,
                repositoryId: undefined,
                prNumber: undefined,
              },
              "pull-requests",
            )}
            className="text-sm font-medium text-[color:var(--rr-color-text)] underline underline-offset-4"
          >
            Choose another repository
          </Link>
        ) : status !== 401 ? (
          <PrMonitorRetry />
        ) : null}
      </section>
    );
  }
}
