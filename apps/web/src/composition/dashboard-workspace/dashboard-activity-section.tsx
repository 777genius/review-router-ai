import { ReviewHistorySection } from "../../features/review-history/server";
import { ReviewStatisticsSection } from "../../features/review-statistics/server";
import { PrMonitorSection } from "../../features/pr-monitor/server";

/** The dashboard routes activity sections; their loaders retain authorization ownership. */
export function DashboardActivitySection({
  section,
  ...props
}: {
  readonly section: "reviews" | "statistics" | "pull-requests";
  readonly workspaceId: string;
  readonly params: Record<string, string | string[] | undefined>;
}) {
  if (section === "reviews") return <ReviewHistorySection {...props} />;
  if (section === "statistics") return <ReviewStatisticsSection {...props} />;
  return <PrMonitorSection {...props} />;
}
