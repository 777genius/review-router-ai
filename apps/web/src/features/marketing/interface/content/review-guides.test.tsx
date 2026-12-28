import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import sitemap from "../../../../../app/sitemap";
import { ReviewGuidePage, reviewGuides } from "./review-guides";

describe("public AI review guides", () => {
  it("renders each guide with setup, limitations, documentation and a sitemap entry", () => {
    for (const [slug, guide] of Object.entries(reviewGuides)) {
      const html = renderToStaticMarkup(<ReviewGuidePage guide={guide} />);
      expect(html).toContain(`<h1`);
      expect(html).toContain(guide.title);
      expect(html).toContain("Continue reading");
      expect(guide.sections.length).toBeGreaterThanOrEqual(3);
      expect(guide.links.length).toBeGreaterThanOrEqual(3);
      expect(
        sitemap().some((route) =>
          route.url.endsWith(`/ai-code-review/${slug}`),
        ),
      ).toBe(true);
    }
  });
});
