import type { Metadata } from "next";
import { createPublicPageMetadata } from "../../src/features/site-identity/application/seo";
import { ProvidersPage } from "../../src/features/marketing/interface/components/providers-page";

export const metadata: Metadata = createPublicPageMetadata({
  title: "AI providers and connection methods",
  description:
    "Find the supported ways to connect Claude, Gemini, Codex, Grok, Kimi, GLM and other AI providers to ReviewRouter.",
  path: "/providers",
});

export default function Page(): React.ReactElement {
  return <ProvidersPage />;
}
