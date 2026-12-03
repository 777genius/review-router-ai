import type { Metadata } from "next";
import { createNoIndexPageMetadata } from "../../../src/features/site-identity/application/seo";
import type { ComponentProps } from "react";
import { SignInPage } from "../../../src/features/auth/interface/components/sign-in-page";

export const dynamic = "force-dynamic";

export const metadata: Metadata = createNoIndexPageMetadata({
  title: "Sign in",
  description:
    "Sign in to ReviewRouter to see your repositories, setup status, and review history.",
});

export default function Page(
  props: ComponentProps<typeof SignInPage>,
): React.ReactElement {
  return <SignInPage {...props} />;
}
