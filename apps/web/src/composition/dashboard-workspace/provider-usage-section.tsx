import { randomUUID } from "node:crypto";
import {
  loadProviderUsage,
  ProviderUsageView,
} from "../../features/provider-usage/server";

export async function ProviderUsageSection({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const now = new Date();
  const initialFilters = {
    purpose: "review" as const,
    from: new Date(now.getTime() - 30 * 86_400_000).toISOString(),
    to: now.toISOString(),
  };
  let report;
  try {
    report = await loadProviderUsage(workspaceId, initialFilters);
  } catch (error) {
    if (error instanceof Error && error.message === "usage_access_denied")
      return (
        <p>
          Usage reports require workspace membership. Repository access alone
          does not grant access to workspace usage.
        </p>
      );
    throw error;
  }
  return (
    <ProviderUsageView
      key={workspaceId}
      workspaceId={workspaceId}
      actorId={report.scope.actorId}
      effectiveAccess={report.scope.effectiveAccess}
      seedId={randomUUID()}
      initialReport={report.report}
      initialFilters={initialFilters}
    />
  );
}
