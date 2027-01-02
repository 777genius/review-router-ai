import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  appendOcrRelatedTargetContext,
  assertOcrRelatedTargetContext,
} from "../review-ocr-related-context-rule";
const fixture = JSON.parse(
  readFileSync(
    new URL("./fixtures/ocr-related-context-rule.v1.json", import.meta.url),
    "utf8",
  ),
);
describe("shared OCR related context", () => {
  it("matches shared exact-byte cases", () => {
    for (const row of fixture.cases) {
      expect(
        appendOcrRelatedTargetContext(row.inputRuleText, row.targets, true),
      ).toBe(row.expectedRuleText);
      expect(() =>
        assertOcrRelatedTargetContext(row.expectedRuleText, row.targets),
      ).not.toThrow();
      expect(() =>
        assertOcrRelatedTargetContext(
          row.expectedRuleText.replace("Review securely.", "Changed."),
          row.targets,
        ),
      ).not.toThrow();
      expect(() =>
        assertOcrRelatedTargetContext(
          row.expectedRuleText.replace("same issue", "other issue"),
          row.targets,
        ),
      ).toThrow();
    }
  });
});
