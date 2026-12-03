import type React from "react";
import type { Metadata } from "next";
import { createNoIndexPageMetadata } from "../../../src/features/site-identity/application/seo";
import { ProviderSetupPreviewPage } from "../../../src/features/provider-setup/interface/components/provider-setup-preview-page";

export const dynamic = "force-dynamic";

export const metadata: Metadata = createNoIndexPageMetadata({
  title: "Provider setup preview",
  description: "Fixture view of the provider setup dialog.",
});

export default function Page(
  props: React.ComponentProps<typeof ProviderSetupPreviewPage>,
): React.ReactElement {
  return <ProviderSetupPreviewPage {...props} />;
}
