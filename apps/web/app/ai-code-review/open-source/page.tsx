import type { Metadata } from "next";
import { createPublicPageMetadata } from "../../../src/features/site-identity/public";
import {
  ReviewGuidePage,
  reviewGuides,
} from "../../../src/features/marketing/ui";

const guide = reviewGuides["open-source"];
export const metadata: Metadata = createPublicPageMetadata({
  title: guide.title,
  description: guide.intro,
  path: "/ai-code-review/open-source",
});

export default function Page(): React.ReactElement {
  return <ReviewGuidePage guide={guide} />;
}
