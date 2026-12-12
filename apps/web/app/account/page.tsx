import type { Metadata } from "next";
import { createNoIndexPageMetadata } from "../../src/features/site-identity/public";
import { AccountPage } from "../../src/features/source-connections/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = createNoIndexPageMetadata({
  title: "Account",
  description:
    "Manage how you sign in and which sources ReviewRouter reads repositories from.",
});

export default function Page(): Promise<React.ReactElement> {
  return AccountPage();
}
