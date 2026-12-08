import { z } from "zod";
import type { ConsumerControlClient } from "@agent-teams/account-gateway/http";
import type { PersonalAccountOperationStore } from "@reviewrouter/features-provider-accounts";
import type { PersonalCanonicalOperationStore } from "@reviewrouter/features-provider-accounts/synchronization";
import type {
  CredentialImportMethod,
  AccountProfileView,
} from "../../../provider-catalog/public";
import type { AccountLimitsService } from "../../features/limits/server";
import type { AccountMetadataService } from "../../../account-metadata/server";
import type { AccountLifecycleRead } from "../../features/lifecycle/server";
import type { AccountInventoryRead } from "./account-inventory-enrichment";
import type { createDisabledPersonalAccountsAdapter } from "./disabled-personal-accounts-adapter";
import type { AccountOperationView } from "../../application/account-views";
import type { getPrisma } from "../../../../platform/database/prisma";

export type AccountAuthorizationDatabase = Pick<
  ReturnType<typeof getPrisma>,
  "user" | "userExternalIdentity" | "workspace" | "centralAccountBinding"
>;

export const personalCanonicalNonce = z
  .string()
  .uuid()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );

export type PersonalAdapter = Pick<
  ReturnType<typeof createDisabledPersonalAccountsAdapter>,
  "list" | "connect" | "operation" | "completeOAuth" | "pollOAuth"
>;
export type QualifiedProfile = AccountProfileView;
export type PersonalCanonicalOperationView = AccountOperationView & {
  resume?: {
    kind: "reconnect";
    connectionId: string;
    profileId: string;
    gatewayRevision: number;
    mirrorRevision: number;
    credentialImportMethod?: CredentialImportMethod;
  };
};
export type PersonalAccountDependencies = {
  limits?: AccountLimitsService;
  metadata?: AccountMetadataService;
  authorizeUser(): Promise<string>;
  lifecycleReader?: {
    get(
      accountRef: string,
      options?: { signal?: AbortSignal },
    ): Promise<AccountLifecycleRead>;
    compatible(options?: { signal?: AbortSignal }): Promise<boolean>;
    writable(options?: { signal?: AbortSignal }): Promise<boolean>;
  };
  readLifecycleAction?: (
    sourceId: string,
    operationId: string,
  ) => Promise<"suspend" | "resume" | "delete" | null>;
  store: PersonalAccountOperationStore;
  canonical: PersonalCanonicalOperationStore;
  control: Pick<
    ConsumerControlClient,
    "profiles" | "get" | "operation" | "rename" | "reconnect" | "disable"
  > &
    Partial<
      Pick<
        ConsumerControlClient,
        | "beginOAuthReconnect"
        | "completeOAuth"
        | "beginConnection"
        | "reconnectConnection"
        | "readConnection"
        | "submitConnection"
        | "pollConnection"
      >
    >;
  profiles: readonly {
    id: string;
    label: string;
    provider?: NonNullable<AccountProfileView["provider"]>;
    authKind: "api_key" | "oauth";
    canReconnect?: boolean;
    oauthMethods?: NonNullable<AccountProfileView["oauthMethods"]>;
    dedicatedBaseURL?: string;
    connection?: AccountProfileView["connection"];
    availability?: AccountProfileView["availability"];
  }[];
  /** Current connection admission/display only; original recovery needs no discovery. */
  catalogue?: (read?: AccountInventoryRead) => Promise<AccountProfileView[]>;
  personalAdapterFactory(input: {
    authorizeUser(): Promise<string>;
    profiles: ReadonlyMap<string, "api-key-create" | "oauth-begin">;
    connectionProfiles?: readonly Pick<
      AccountProfileView,
      | "id"
      | "label"
      | "connection"
      | "oauthMethods"
      | "authKind"
      | "canReconnect"
      | "availability"
    >[];
  }): PersonalAdapter;
  /** Bounded exact-ID fence delivery/ACK only; no credential or inference ingress. */
  deliverFences(actorUserId: string, clientOperationId: string): Promise<void>;
};
