import type { Metadata } from "next";
import { createNoIndexPageMetadata } from "../../../src/features/site-identity/application/seo";
import { MemoryPreviewPage } from "../../../src/features/memory/interface/components/memory-preview-page";

export const dynamic = "force-dynamic";

export const metadata: Metadata = createNoIndexPageMetadata({
  title: "Memory Preview",
  description:
    "Preview approved review knowledge in the ReviewRouter memory dashboard.",
});

export default function Page(): React.ReactElement {
  return <MemoryPreviewPage />;
}
