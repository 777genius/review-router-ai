import {
  ProviderManagementDeniedError,
  type ProviderManagementDenialReason,
} from "@reviewrouter/features-review-config";
import type { ProviderSetupDenialReason } from "./provider-setup-model";
import { safeDashboardErrorCode } from "../../dashboard-mutations/public";

/** Outcome of one repository of a provider assignment. */
export type ProviderSetupAssignmentResult = Readonly<{
  repositoryId: string;
  fullName: string;
  status: "applied" | "denied" | "conflict" | "failed";
  /** Policy reason of a denial, as the dialog explains it. */
  reason?: ProviderSetupDenialReason;
  /** Error code of a failure. */
  error?: string;
}>;

export type ProviderSetupActionResult =
  | Readonly<{
      status: "saved";
      results: readonly ProviderSetupAssignmentResult[];
    }>
  | Readonly<{
      status: "error";
      error: string;
      reason?: ProviderManagementDenialReason;
    }>;

/** Outcome of a write from the Providers list. */
export type ProviderProfileActionResult =
  | Readonly<{ status: "saved"; created?: boolean }>
  | Readonly<{
      status: "error";
      error: string;
      reason?: ProviderManagementDenialReason;
      /** What blocks a removal or a model edit, by repository name. */
      blocking?: Readonly<{
        workspaceDefault: boolean;
        repositories: readonly string[];
      }>;
    }>;

export function actionError(
  error: unknown,
): Extract<ProviderSetupActionResult, { status: "error" }> {
  if (error instanceof ProviderManagementDeniedError)
    return {
      status: "error",
      error: "provider_management_forbidden",
      reason: error.reason,
    };
  return { status: "error", error: safeDashboardErrorCode(error) };
}
