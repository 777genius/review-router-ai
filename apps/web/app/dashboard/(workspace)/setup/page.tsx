import type { Metadata } from "next";
import { createNoIndexPageMetadata } from "../../../../src/features/site-identity/public";
import { DashboardWorkspacePage } from "../../../../src/composition/dashboard-workspace/dashboard-workspace-entry";

export const dynamic = "force-dynamic";

export const metadata: Metadata = createNoIndexPageMetadata({
  title: "Provider connections",
  description:
    "Manage provider connections, workspace access, and account credentials for ReviewRouter reviews.",
});

export default async function DashboardSetupPage({
  searchParams,
}: {
  readonly searchParams?: Promise<
    Record<string, string | string[] | undefined>
  >;
}): Promise<React.ReactElement> {
  return (
    <DashboardWorkspacePage searchParams={searchParams} forcedSection="setup" />
  );
}
