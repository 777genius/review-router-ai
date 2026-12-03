import type { Metadata } from "next";
import { createNoIndexPageMetadata } from "../../../src/features/site-identity/application/seo";
import type { ComponentProps } from "react";
import { GitLabSetupPage } from "../../../src/features/source-connections/interface/components/setup/gitlab/gitlab-setup-page";

export const dynamic = "force-dynamic";

export const metadata: Metadata = createNoIndexPageMetadata({
  title: "Connect GitLab",
  description:
    "Connect GitLab repositories to ReviewRouter without storing GitLab access tokens.",
});

export default function Page(
  props: ComponentProps<typeof GitLabSetupPage>,
): React.ReactElement {
  return <GitLabSetupPage {...props} />;
}
