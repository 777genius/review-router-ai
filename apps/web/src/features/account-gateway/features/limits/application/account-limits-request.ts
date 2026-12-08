import type { AccountLimitsView, AccountsResult } from "../../../public";

export type AccountLimitsRequest = {
  context: string;
  connectionId: string;
  workspaceId?: string | undefined;
};

/** Owner-authorized quota refresh; the parent supplies the Server Action transport. */
export type AccountLimitsRefresh = (
  request: AccountLimitsRequest,
) => Promise<AccountsResult<AccountLimitsView>>;
