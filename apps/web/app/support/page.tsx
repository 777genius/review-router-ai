import type { Metadata } from "next";
import { reviewRouterContactEmail } from "../../src/features/site-identity/application/public-urls";
import { createPublicPageMetadata } from "../../src/features/site-identity/application/seo";
import { SupportPage } from "../../src/features/marketing/interface/components/support-page";

export const metadata: Metadata = createPublicPageMetadata({
  title: "Support",
  description: `Email ${reviewRouterContactEmail} for help with ReviewRouter. What to include, where to report bugs and security issues, and what happens to what you send.`,
  path: "/support",
});

export default function Page(): React.ReactElement {
  return <SupportPage />;
}
