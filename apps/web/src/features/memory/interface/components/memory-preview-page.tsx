import type { ReactElement } from "react";
import { notFound } from "next/navigation";
import { MemoryKnowledgePreview } from "./memory-knowledge-preview";

export function MemoryPreviewPage(): ReactElement {
  if (process.env.REVIEW_ROUTER_ENABLE_MEMORY_PREVIEW !== "1") {
    notFound();
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-7xl flex-col px-4 py-6 sm:px-6 md:py-10">
      <MemoryKnowledgePreview />
    </main>
  );
}
