import type { Metadata } from "next";
import { createPublicPageMetadata } from "../../src/features/site-identity/public";
import { SecurityPage } from "../../src/features/marketing/interface/components/security-page";

export const metadata: Metadata = createPublicPageMetadata({
  title: "Security model for AI code review",
  description:
    "ReviewRouter security model for privacy-first AI code review: GitHub App setup, GitHub Actions execution, OIDC runtime config, and secret boundaries.",
  path: "/security",
});

export default function Page(): React.ReactElement {
  return <SecurityPage />;
}
