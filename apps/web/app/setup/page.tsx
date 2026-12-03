import type { Metadata } from "next";
import { createNoIndexPageMetadata } from "../../src/features/site-identity/application/seo";
import type { ComponentProps } from "react";
import { SetupPage } from "../../src/features/repository/interface/components/setup-page";

export const dynamic = "force-dynamic";

export const metadata: Metadata = createNoIndexPageMetadata({
  title: "Setup",
  description:
    "ReviewRouter GitHub App setup flow for connecting installations to the private dashboard.",
});

export default function Page(
  props: ComponentProps<typeof SetupPage>,
): React.ReactElement {
  return <SetupPage {...props} />;
}
