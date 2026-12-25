import type { Metadata } from "next";
import type { ComponentProps } from "react";
import { createNoIndexPageMetadata } from "../../../../src/features/site-identity/public";
import { GitLabInstanceAppPage } from "../../../../src/features/source-connections/server";
import { GitLabRepositoryCatalogue } from "../../../../src/features/account-settings/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = createNoIndexPageMetadata({
  title: "Your GitLab",
  description: "Register an OAuth application of your self-managed GitLab.",
});

export default function Page(
  props: Pick<ComponentProps<typeof GitLabInstanceAppPage>, "searchParams">,
): Promise<React.ReactElement> {
  return GitLabInstanceAppPage({
    ...props,
    renderCatalogue: (instance) => (
      <GitLabRepositoryCatalogue setupAllowed instance={instance} />
    ),
  });
}
