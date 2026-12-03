import type { Metadata } from "next";
import { createPublicPageMetadata } from "../../src/features/site-identity/application/seo";
import { FairUsePage } from "../../src/features/marketing/interface/components/fair-use-page";

export const metadata: Metadata = createPublicPageMetadata({
  title: "Fair use limits",
  description:
    "ReviewRouter fair use limits for beta workspaces, repository sync, setup PRs, OIDC exchange, health reports, and dashboard writes.",
  path: "/fair-use",
});

export default function Page(): React.ReactElement {
  return <FairUsePage />;
}
