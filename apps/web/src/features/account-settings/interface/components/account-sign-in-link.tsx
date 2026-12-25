"use client";

import { usePathname } from "next/navigation";
import { LinkButton } from "@reviewrouter/ui";

/**
 * The account layout cannot see which subsection was requested, so the link
 * reads it here: signing in returns to that page instead of the account root.
 */
export function AccountSignInLink(): React.ReactElement {
  const pathname = usePathname();
  const callbackUrl = pathname.startsWith("/account") ? pathname : "/account";
  return (
    <LinkButton
      href={"/auth/signin?" + new URLSearchParams({ callbackUrl }).toString()}
    >
      Sign in
    </LinkButton>
  );
}
