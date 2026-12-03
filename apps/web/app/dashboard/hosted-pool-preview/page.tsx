import type React from "react";
import type { Metadata } from "next";
import { createNoIndexPageMetadata } from "../../../src/features/site-identity/application/seo";
import { HostedPoolPreviewPage } from "../../../src/features/hosted-account-pool/interface/components/hosted-pool-preview-page";

export const dynamic = "force-dynamic";

export const metadata: Metadata = createNoIndexPageMetadata({
  title: "ChatGPT accounts",
  description: "ChatGPT accounts ReviewRouter uses for hosted reviews.",
});

export default function Page(
  props: React.ComponentProps<typeof HostedPoolPreviewPage>,
): React.ReactElement {
  return <HostedPoolPreviewPage {...props} />;
}
