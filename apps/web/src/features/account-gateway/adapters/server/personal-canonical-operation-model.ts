import * as c from "@agent-teams/account-gateway/contracts";
import { z } from "zod";
import type { AccountOperationView } from "../../application/account-views";
import {
  personalCanonicalNonce as nonce,
  type PersonalCanonicalOperationView,
} from "./personal-account-adapter-contract";

const revision = z.number().int().min(1).max(2147483646);
const label = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine(
    (value) =>
      Buffer.byteLength(value, "utf8") <= 400 &&
      [...value].every((character) => {
        const code = character.charCodeAt(0);
        return code >= 0x20 && code !== 0x7f;
      }),
  );
const credentialImportMethod = z.enum(["refresh_token", "oauth_auth_json"]);
export const fresh = z.strictObject({
  nonce,
  profileId: c.reference,
  label: label.optional(),
  baseURL: z.string().max(2048).optional(),
  method: z.enum(["device_code", "browser"]).optional(),
  credentialImportMethod: credentialImportMethod.optional(),
});
export const existing = z.strictObject({
  kind: z.enum(["rename", "reconnect", "disable"]),
  credentialImportMethod: credentialImportMethod.optional(),
  nonce,
  connectionId: c.reference,
  mirrorRevision: revision,
  gatewayRevision: c.revision.optional(),
  profileId: c.reference.optional(),
  label: label.optional(),
});
export class Denied extends Error {}
export const operationState = (phase: string): AccountOperationView["state"] =>
  phase === "applied" || phase === "rejected" || phase === "unknown"
    ? phase
    : "pending";
export const unknown = (value: string): PersonalCanonicalOperationView => ({
  nonce: value,
  state: "unknown",
  cleanup: "unresolved",
});
