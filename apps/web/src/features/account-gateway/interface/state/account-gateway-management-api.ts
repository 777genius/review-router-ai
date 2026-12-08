import {
  beginGatewayOAuth,
  beginGatewayNativeConnection,
  continueGatewayNativeConnection,
  completeGatewayOAuth,
  pollGatewayOAuth,
  listGatewayAccounts,
  mutateGatewayAccount,
  readGatewayOperation,
  submitGatewayApiKey,
} from "../../adapters/actions/account-gateway-account-actions";
import type {
  AccountOperationView,
  AccountsResult,
} from "../../application/account-views";

export type AccountGatewayManagementApi = Pick<
  typeof defaultManagementApi,
  | "listGatewayAccounts"
  | "mutateGatewayAccount"
  | "submitGatewayApiKey"
  | "readGatewayOperation"
  | "beginGatewayOAuth"
  | "completeGatewayOAuth"
> & {
  beginGatewayNativeConnection?: typeof beginGatewayNativeConnection;
  continueGatewayNativeConnection?: typeof continueGatewayNativeConnection;
  pollGatewayOAuth?: (
    context: string,
    nonce: string,
  ) => Promise<AccountsResult<AccountOperationView>>;
};
export const defaultManagementApi = {
  listGatewayAccounts,
  mutateGatewayAccount,
  submitGatewayApiKey,
  readGatewayOperation,
  beginGatewayOAuth,
  beginGatewayNativeConnection,
  continueGatewayNativeConnection,
  completeGatewayOAuth,
  pollGatewayOAuth,
};
