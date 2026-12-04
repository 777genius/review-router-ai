import type * as c from "@agent-teams/account-gateway/contracts";
import type { ProviderKind } from "@reviewrouter/features-review-providers";
import type { AccountConnectionView } from "./connection-capabilities";

/** A connection profile of the account catalog, as the dashboard shows it. */
export type AccountProfileView = {
  availability?: "enabled" | "deployment_configuration_required" | undefined;
  id: string;
  label: string;
  protocol: c.Profile["protocol"];
  models: string[];
  connection?: AccountConnectionView | undefined;
  // Trusted configured vendor; never derived from an editable account label.
  provider?: ProviderKind | "nvidia";
  // Additive display fields; older safe bootstrap consumers may omit them.
  // The authorized adapter always supplies both from its configured catalog.
  authKind?: c.Profile["authKinds"][number];
  canReconnect?: boolean;
  oauthMethods?: readonly ("device_code" | "browser")[];
  // Trusted deployment binding to the Gateway's fixed profile, never a caller override.
  dedicatedBaseURL?: string;
};
