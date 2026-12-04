import { ReviewHistorySection } from "./review-history-section";
import { ReviewStatisticsSection } from "./review-statistics-section";
import { PrMonitorSection } from "./pr-monitor-section";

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
