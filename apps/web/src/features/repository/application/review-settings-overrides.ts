import type { RepositoryReviewSettings } from "@reviewrouter/features-review-config/review-policy-document";
import { repositoryPolicyFormFields } from "../../dashboard-mutations/public";

type OverrideField = (typeof repositoryPolicyFormFields)[number];

export function overrideCount(overrides: RepositoryReviewSettings): number {
  return repositoryPolicyFormFields.filter((field) =>
    isOverridden(overrides, field),
  ).length;
}

export function isOverridden(
  overrides: RepositoryReviewSettings | undefined,
  field: OverrideField,
): boolean {
  if (!overrides) return false;
  const [root, leaf] = field;
  const value = overrides[root];
  return leaf === undefined
    ? Object.hasOwn(overrides, root)
    : value != null && typeof value === "object" && Object.hasOwn(value, leaf);
}

export function repositorySettingsSummary(input: {
  readonly overrides: RepositoryReviewSettings | null;
  readonly legacy: boolean;
}): string {
  if (input.legacy) return "retired format";
  const count = input.overrides ? overrideCount(input.overrides) : 0;
  return count === 0
    ? "inherits workspace"
    : `${count} ${count === 1 ? "option" : "options"} overridden`;
}

export function overrideFieldLabel(field: readonly string[]): string {
  return (field.at(-1) ?? "")
    .replace(/([A-Z])/g, " $1")
    .replace(/^./, (value) => value.toUpperCase());
}
