import type { Metadata } from "next";
import { createNoIndexPageMetadata } from "../../src/features/site-identity/application/seo";
import type { ComponentProps } from "react";
import { ConnectionsPage } from "../../src/features/source-connections/interface/components/connections-page";

export const dynamic = "force-dynamic";

export const metadata: Metadata = createNoIndexPageMetadata({
  title: "Source connections",
  description:
    "Manage your GitHub repository connection separately from sign-in.",
});

export default function Page(
  props: ComponentProps<typeof ConnectionsPage>,
): React.ReactElement {
  return <ConnectionsPage {...props} />;
}
