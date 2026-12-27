import { describe, expect, it } from "vitest";
import { GET } from "./route";

const endpoint = "https://example.com/review-risk/v1.svg";

describe("review risk image", () => {
  it("renders the independent risk levels and preserves unavailable evidence", async () => {
    const response = GET(
      new Request(`${endpoint}?merge=1&security=unknown&layout=compact`),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("image/svg+xml");
    const svg = await response.text();
    expect(svg).toContain("Merge risk: Minimal, level 1 of 5");
    expect(svg).toContain("Security risk: insufficient evidence");
    expect(svg).toContain('viewBox="0 0 365 222"');
  });

  it.each([
    "merge=1&security=0",
    "merge=1&merge=5&security=2",
    "merge=1&security=2&head=private",
  ])("rejects invalid or extraneous input %s", (query) => {
    expect(GET(new Request(`${endpoint}?${query}`)).status).toBe(400);
  });
});
