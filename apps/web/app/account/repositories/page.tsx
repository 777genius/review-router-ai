import type { Metadata } from "next";
import type { ComponentProps } from "react";
import { createNoIndexPageMetadata } from "../../../src/features/site-identity/public";
import { AccountRepositoriesPage } from "../../../src/features/account-settings/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = createNoIndexPageMetadata({
  title: "Repositories",
  description:
    "Manage your GitHub and GitLab connections separately from sign-in.",
});

export default function Page(
  props: ComponentProps<typeof AccountRepositoriesPage>,
): Promise<React.ReactElement | null> {
  return AccountRepositoriesPage(props);
}
