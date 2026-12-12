import type { Metadata } from "next";
import { createNoIndexPageMetadata } from "../../src/features/site-identity/public";
import { AccountOverviewPage } from "../../src/features/account-settings/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = createNoIndexPageMetadata({
  title: "Account",
  description:
    "Your account, how you sign in and which sources ReviewRouter reads repositories from.",
});

export default function Page(): Promise<React.ReactElement | null> {
  return AccountOverviewPage();
}
