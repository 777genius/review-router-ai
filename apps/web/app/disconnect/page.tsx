import type { Metadata } from "next";
import { createPublicPageMetadata } from "../../src/features/site-identity/application/seo";
import { DisconnectPage } from "../../src/features/source-connections/interface/components/disconnect-page";

export const metadata: Metadata = createPublicPageMetadata({
  title: "Disconnect ReviewRouter",
  description:
    "How to disconnect ReviewRouter cleanly by uninstalling the GitHub App, removing workflow files, rotating secrets, and requesting metadata deletion.",
  path: "/disconnect",
});

export default function Page(): React.ReactElement {
  return <DisconnectPage />;
}
