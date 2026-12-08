import * as c from "@agent-teams/account-gateway/contracts";
import { z } from "zod";

export const uuid = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
export const label = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((v) =>
    Array.from(v).every(
      (character) =>
        character.charCodeAt(0) > 31 && character.charCodeAt(0) !== 127,
    ),
  );
export const mirrorRevision = z.number().int().min(1).max(2147483646);
export const existing = {
  connectionId: c.reference,
  gatewayRevision: c.revision,
  mirrorRevision,
};
export const codexOAuthProfileId = "openai-codex-oauth-responses-v1";
export const claudeOAuthProfileId = "anthropic-claude-oauth-messages-v1";
const credentialImportMethod = z.enum(["refresh_token", "oauth_auth_json"]);
const oauthIntentSchema = z.strictObject({
  nonce: uuid,
  profileId: c.reference,
  label,
  method: z.enum(["device_code", "browser"]).optional(),
});
export const personalConnectIntentSchema = oauthIntentSchema.extend({
  credentialImportMethod: credentialImportMethod.optional(),
});
export const oauthBeginIntentSchema = z.union([
  oauthIntentSchema.extend({
    label: label.or(z.string().trim().length(0)).optional(),
  }),
  z.strictObject({
    nonce: uuid,
    ...existing,
    method: z.enum(["device_code", "browser"]).optional(),
  }),
]);
export const intentSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("connect"),
    nonce: uuid,
    profileId: c.reference,
    label: label.or(z.string().trim().length(0)).optional(),
    baseURL: z.string().max(2048).optional(),
    credentialImportMethod: credentialImportMethod.optional(),
  }),
  z.strictObject({
    kind: z.literal("rename"),
    nonce: uuid,
    ...existing,
    label,
  }),
  z.strictObject({
    kind: z.literal("reconnect"),
    nonce: uuid,
    ...existing,
    credentialImportMethod: credentialImportMethod.optional(),
  }),
  z.strictObject({ kind: z.literal("disable"), nonce: uuid, ...existing }),
]);
