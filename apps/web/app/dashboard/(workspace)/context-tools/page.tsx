import type { Metadata } from "next";
import { createNoIndexPageMetadata } from "../../../../src/features/site-identity/application/seo";
import type { ComponentProps } from "react";
import { ContextToolsPage } from "../../../../src/features/context-tools/interface/components/context-tools-page";

export const dynamic = "force-dynamic";

export const metadata: Metadata = createNoIndexPageMetadata({
  title: "Context tools",
  description: "Workspace HTTPS MCP connections.",
});

export default function Page(
  props: ComponentProps<typeof ContextToolsPage>,
): React.ReactElement {
  return <ContextToolsPage {...props} />;
}
