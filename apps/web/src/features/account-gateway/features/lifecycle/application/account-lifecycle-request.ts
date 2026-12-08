import { z } from "zod";
import type { AccountLifecycleReceipt } from "@reviewrouter/features-provider-accounts/synchronization";
import type { AccountsResult } from "../../../public";

export const accountLifecycleRequest = z.strictObject({
  nonce: z
    .string()
    .uuid()
    .regex(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    ),
  connectionId: z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/)
    .max(256),
  action: z.enum(["suspend", "resume", "delete"]),
  mirrorRevision: z.number().int().positive().max(2147483646),
  gatewayRevision: z.number().int().positive().safe(),
  authorizationEpoch: z.number().int().positive().safe(),
});
export type AccountLifecycleRequest = z.infer<typeof accountLifecycleRequest>;
export type AccountLifecycleView = {
  nonce: string;
  operationId: string;
  action: AccountLifecycleRequest["action"];
  phase: AccountLifecycleReceipt["phase"];
  closureComplete: boolean;
};

/** Client transport the lifecycle controls use; the parent supplies it. */
export type AccountLifecycleApi = {
  mutate(
    context: string,
    workspaceId: string,
    request: AccountLifecycleRequest,
  ): Promise<AccountsResult<AccountLifecycleView>>;
  continue(
    context: string,
    workspaceId: string,
    operationId: string,
  ): Promise<AccountsResult<AccountLifecycleView>>;
  read(
    context: string,
    workspaceId: string,
    request: { nonce: string } | { operationId: string },
  ): Promise<AccountsResult<AccountLifecycleView>>;
};
