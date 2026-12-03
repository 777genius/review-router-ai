import type { Metadata } from "next";
import { createPublicPageMetadata } from "../src/features/site-identity/application/seo";
import {
  HomePage,
  homeSeoDescription,
} from "../src/features/marketing/interface/components/home-page";

export const metadata: Metadata = createPublicPageMetadata({
  title: "Open-source AI code review | Full control and security",
  description: homeSeoDescription,
  path: "/",
});

export default function Page(): React.ReactElement {
  return <HomePage />;
}
