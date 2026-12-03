import type { Metadata } from "next";
import { createPublicPageMetadata } from "../../src/features/site-identity/application/seo";
import { GettingStartedPage } from "../../src/features/marketing/interface/components/getting-started-page";

export const metadata: Metadata = createPublicPageMetadata({
  title: "Getting started with ReviewRouter",
  description:
    "Install the ReviewRouter GitHub App, choose Codex, Claude Code, MiMo Token Plan, OpenRouter or Kimi Code, merge the setup PR and open a pull request. Or self-host ReviewRouter with the guided installer.",
  path: "/getting-started",
});

export default function Page(): React.ReactElement {
  return <GettingStartedPage />;
}
