import type { Metadata } from "next";
import { createPublicPageMetadata } from "../../src/features/site-identity/application/seo";
import { ComparePage } from "../../src/features/marketing/interface/components/compare-page";

export const metadata: Metadata = createPublicPageMetadata({
  title: "ReviewRouter vs AI code review apps",
  description:
    "Compare ReviewRouter with CodeRabbit, Qodo, Greptile, GitHub Copilot Code Review, Cursor Bugbot, Claude Code Review and Graphite Agent: where reviews run, supported platforms and self-hosting.",
  path: "/compare",
});

export default function Page(): React.ReactElement {
  return <ComparePage />;
}
