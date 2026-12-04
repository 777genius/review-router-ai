import type * as c from "@agent-teams/account-gateway/contracts";
import type {
  AccountLimitsView,
  AccountMetadataView,
} from "@reviewrouter/features-provider-accounts";
import type { AccountUsageView } from "../../account-metadata/public";
import type {
  AccountModelCatalogView,
  AccountProfileView,
  CredentialImportMethod,
  NativeConnectionMethod,
  NativeConnectionSelection,
  NativeCredentialAttestation,
  ProviderIdentity,
} from "../../provider-catalog/public";
import type { ReviewAgentProfile } from "@reviewrouter/features-review-run-control";
import type { AccountDiagnosis } from "./account-diagnosis";

export type { AccountLimitsView } from "@reviewrouter/features-provider-accounts";

/** Client-safe views of the account gateway; the server adapter produces them. */
export type AccountsResult<T> =
  | { status: "ok"; value: T }
  | {
      status: "denied" | "conflict" | "invalid" | "unavailable";
      diagnosis?: AccountDiagnosis;
    };

export type AccountAllowedAction =
  | "rename"
  | "reconnect"
  | "retire"
  | "detach"
  | "access"
  | "checkStatus"
  | "suspend"
  | "resume"
  | "delete";
export type AccountOwnerView =
  | {
      kind: "personal";
      isViewer: boolean;
      handle: string | null;
      avatarUrl: string | null;
    }
  | { kind: "organization"; label: string; avatarUrl: string | null }
  | { kind: "operator"; label: string };
export type AccountView = {
  /** Trusted configured vendor fallback; connection.provider is the upstream when available. */
  provider?: AccountProfileView["provider"];
  modelCatalog?: AccountModelCatalogView;
  connection?: AccountProfileView["connection"];
  origin?: "organization" | "personal" | "operator";
  // Display-only identity fact; never permission to manage a shared source.
  isOwnedByViewer?: boolean;
  /** Workspace overview only: the viewer's own personal connection id. */
  sourceId?: string;
  canManage?: boolean;
  owner?: AccountOwnerView;
  allowedActions?: readonly AccountAllowedAction[];
  connectionId: string;
  label: string;
  profileId: string;
  profileLabel: string;
  authKind?: NonNullable<AccountProfileView["authKind"]>;
  nativeCredential?: NativeCredentialAttestation;
  state: c.Account["state"] | "suspended";
  authorizationEpoch?: number;
  lifecycle?: {
    status: "available" | "pending" | "support_required" | "unavailable";
    operationId?: string;
    action?: "suspend" | "resume" | "delete";
  };
  readiness?: "ready" | "pending" | "unavailable" | "unknown";
  gatewayRevision: number;
  mirrorRevision: number;
  binding: {
    id: string;
    revision: number;
    state: "active" | "revoked";
    fencePending: boolean;
  } | null;
  // Optional display projection; older safe bootstrap consumers may omit it.
  usage?: AccountUsageView;
  limits?: AccountLimitsView;
  metadata?: AccountMetadataView;
};
export type AccountsPage = {
  canGrantOperatorUse?: boolean;
  accounts: AccountView[];
  profiles: AccountProfileView[];
  nextCursor: string | null;
};
export type AccountOperationView = {
  native?: {
    connection: NativeConnectionSelection;
    method: NativeConnectionMethod;
    credential?: NativeCredentialAttestation;
  };
  nonce: string;
  state: c.Operation["state"];
  oauthMethod?: "device_code" | "browser";
  completion?: {
    providerLabel: string;
    providerId?: ProviderIdentity | undefined;
    inputKind: "none" | "callback_url" | "authorization_code";
  };
  account?: AccountView;
  // Original safe reconnect fields, present only after durable fences are ready.
  // A continuation re-enters a credential using this same nonce.
  resume?: {
    kind: "reconnect";
    connectionId: string;
    profileId: string;
    gatewayRevision: number;
    mirrorRevision: number;
    credentialImportMethod?: CredentialImportMethod;
    nativeConnection?: NativeConnectionSelection;
  };
  // Management disable is logical denial. This SDK supplies no erasure/transport cleanup proof.
  cleanup: "unresolved";
};
export type AccountOAuthIntent = Pick<c.OAuthBegin, "profileId" | "method"> & {
  nonce: string;
  label?: string;
};
export type AccountOAuthReconnectIntent = {
  method?: "device_code" | "browser";
  nonce: string;
  connectionId: string;
  gatewayRevision: number;
  mirrorRevision: number;
};
export type AccountOAuthCompletion =
  | { nonce: string; callbackURL: string }
  | { nonce: string; authorizationCode: string }
  | { nonce: string; authorizationResult: string };
// A fresh Begin response is a one-off handoff, never list/operation/cache metadata.
export type AccountOAuthBeginView = {
  operation: AccountOperationView;
  authorizationURL?: string;
  deviceAuthorization?: {
    userCode: string;
    verificationURL: string;
    expiresAt: string;
    intervalSeconds: number;
  };
};
export type AccountIntent = {
  kind: "connect" | "rename" | "reconnect" | "disable";
  nonce: string;
  connectionId?: string;
  profileId?: string;
  label?: string;
  baseURL?: string;
  credentialImportMethod?: CredentialImportMethod;
  gatewayRevision?: number;
  mirrorRevision?: number;
};
export type AccountsBootstrap = {
  context: string;
  page: AccountsResult<AccountsPage>;
};

/** An approved engine profile offered on the Account Gateway provider row. */
export type GatewayAgentProfileOption = {
  readonly profileRef: string;
  readonly agentKind: ReviewAgentProfile["agentKind"];
  readonly label: string;
  readonly description: string;
};
