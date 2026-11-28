import { randomUUID } from "node:crypto";
import { unstable_rethrow } from "next/navigation";
import { PrMonitorRetry, PrMonitorView } from "../../src/features/pr-monitor";
import { prMonitorHost } from "../../src/server/pr-monitor-host";
import {
  loadPrMonitorBootstrap,
  prMonitorErrorStatus,
} from "../../src/server/pr-monitor/composition/root";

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
      typeof params.repositoryId === "string" ? params.repositoryId : undefined,
    );
    const number =
      typeof params.prNumber === "string" && /^[1-9]\d*$/.test(params.prNumber)
        ? Number(params.prNumber)
        : null;
    return (
      <PrMonitorView
        {...initial}
        seedId={randomUUID()}
        now={new Date().toISOString()}
        initialNumber={
          number !== null &&
          Number.isSafeInteger(number) &&
          number <= 2_147_483_647
            ? number
            : null
        }
      />
    );
  } catch (error) {
    unstable_rethrow(error);
    const status = prMonitorErrorStatus(error);
    return (
      <section id="dashboard-section-content" aria-label="Pull requests">
        <h1 className="text-2xl font-semibold">Pull requests</h1>
        <p role="alert" className="my-6 text-sm leading-7 text-slate-400">
          {status === 401
            ? "Sign in to view your pull requests."
            : status === 403
              ? "You do not have access to pull requests in this workspace."
              : status === 400
                ? "Choose an available GitHub repository in this workspace."
                : "Pull requests could not be loaded. Try again in a moment."}
        </p>
        {status !== 401 ? <PrMonitorRetry /> : null}
      </section>
    );
  }
}
