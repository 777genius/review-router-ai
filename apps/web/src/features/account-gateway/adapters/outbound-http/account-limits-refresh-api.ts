import { AccountDiagnosisError } from "../../application/account-diagnosis";
import type {
  AccountLimitsView,
  AccountsResult,
} from "../../application/account-views";
import type { AccountLimitsRequest } from "../../features/limits/public";

/** Explicit, owner-authorized quota metadata refresh; never runs a model. */
export async function refreshAccountLimits(
  request: AccountLimitsRequest,
): Promise<AccountsResult<AccountLimitsView>> {
  try {
    const { refreshAccountLimitsAction } =
      await import("../actions/account-limits-actions");
    return await refreshAccountLimitsAction({
      context: request.context,
      connectionId: request.connectionId,
      ...(request.workspaceId && request.context.startsWith("personal-")
        ? { workspaceId: request.workspaceId }
        : {}),
    });
  } catch {
    // Server Action transport exceptions are not trusted product messages.
    throw new AccountDiagnosisError({ code: "unavailable", source: "network" });
  }
}
