import { createHmac, timingSafeEqual } from "node:crypto";
import { getTokenEncryptionStatus } from "../github/token-crypto";

/** Derive independent per-project webhook secrets from existing server custody.
 * The result is sent only to GitLab's webhook settings, never to CI or a model. */
export function deriveGitLabWebhookSecret(
  projectId: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  if (
    !/^[1-9][0-9]{0,15}$/u.test(projectId) ||
    !Number.isSafeInteger(Number(projectId))
  )
    throw new Error("gitlab_webhook_project_invalid");
  if (!getTokenEncryptionStatus(env).configured)
    throw new Error("gitlab_webhook_secret_unavailable");
  return createHmac("sha256", env.REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY!.trim())
    .update(`reviewrouter:gitlab:webhook:v1:${projectId}`, "utf8")
    .digest("hex");
}

export function verifyGitLabWebhookSecret(input: {
  projectId: string;
  provided: unknown;
  env?: Readonly<Record<string, string | undefined>>;
}): boolean {
  if (
    typeof input.provided !== "string" ||
    !/^[a-f0-9]{64}$/u.test(input.provided)
  )
    return false;
  const expected = deriveGitLabWebhookSecret(input.projectId, input.env);
  return timingSafeEqual(
    Buffer.from(expected, "hex"),
    Buffer.from(input.provided, "hex"),
  );
}
