import type React from "react";
import { notFound } from "next/navigation";
import { HostedPoolPreviewClient } from "./hosted-pool-preview-client";
import { resolveHostedPoolPreviewScenario } from "../../application/hosted-pool-preview-fixtures";

type HostedPoolPreviewPageProps = {
  readonly searchParams?: Promise<
    Record<string, string | string[] | undefined>
  >;
};

export async function HostedPoolPreviewPage({
  searchParams,
}: HostedPoolPreviewPageProps): Promise<React.ReactElement> {
  if (process.env.REVIEW_ROUTER_ENABLE_HOSTED_POOL_PREVIEW !== "1") {
    notFound();
  }

  const params = searchParams ? await searchParams : {};
  const scenario = resolveHostedPoolPreviewScenario(readParam(params.state));

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-7xl flex-col gap-5 px-4 py-6 sm:px-6 md:py-10">
      <HostedPoolPreviewClient scenario={scenario} />
    </main>
  );
}

function readParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0]?.trim() ?? "";
  return value?.trim() ?? "";
}
