import type { Metadata } from "next";
import { createNoIndexPageMetadata } from "../../../src/features/site-identity/public";
import { AccountSecurityPage } from "../../../src/features/account-settings/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = createNoIndexPageMetadata({
  title: "Sign-in & security",
  description: "Linked accounts, credentials and signed-in devices.",
});

export default function Page(): React.ReactElement {
  return <AccountSecurityPage />;
}
