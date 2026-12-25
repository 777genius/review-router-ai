import { createHmac, timingSafeEqual } from "node:crypto";
import { getTokenEncryptionStatus } from "../github/token-crypto";

/** Non-secret receipt binding the verified URL to the current webhook secret. */
export function gitLabWebhookConfigurationDigest(
  input: {
    readonly projectId: string;
    /** Set for a self-managed instance only. */
    readonly instanceId?: string | undefined;
    readonly apiBaseUrl: string;
    readonly workspaceId: string;
    readonly userId: string;
    readonly authorizationId: string;
  },
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const { projectId } = input;
  if (!input.workspaceId || !input.userId || !input.authorizationId)
    throw new Error("gitlab_webhook_setup_invalid");
  const api = new URL(input.apiBaseUrl);
  if (
    api.protocol !== "https:" ||
    api.username ||
    api.password ||
    api.search ||
    api.hash ||
    (api.pathname !== "" && api.pathname !== "/")
  )
    throw new Error("gitlab_webhook_setup_invalid");
  const url = new URL(
    gitLabWebhookPath(projectId, input.instanceId),
    api,
  ).toString();
  return createHmac(
    "sha256",
    deriveGitLabWebhookSecret(projectId, env, input.instanceId),
  )
    .update(
      JSON.stringify([
        "reviewrouter:gitlab:webhook-receipt:v1",
        url,
        input.workspaceId,
        input.userId,
        input.authorizationId,
      ]),
      "utf8",
    )
    .digest("hex");
}

/** The path without an instance id belongs to GitLab.com. */
export function gitLabWebhookPath(
  projectId: string,
  instanceId?: string,
): string {
  return instanceId
    ? `/webhooks/gitlab/i/${instanceId}/${projectId}`
    : `/webhooks/gitlab/${projectId}`;
}

/** Derive independent per-project webhook secrets from existing server custody.
 * The result is sent only to GitLab's webhook settings, never to CI or a model. */
export function deriveGitLabWebhookSecret(
  projectId: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
  instanceId?: string,
): string {
  if (instanceId !== undefined && !/^[a-f0-9]{32}$/u.test(instanceId))
    throw new Error("gitlab_webhook_project_invalid");
  if (
    !/^[1-9][0-9]{0,15}$/u.test(projectId) ||
    !Number.isSafeInteger(Number(projectId))
  )
    throw new Error("gitlab_webhook_project_invalid");
  if (!getTokenEncryptionStatus(env).configured)
    throw new Error("gitlab_webhook_secret_unavailable");
  return createHmac("sha256", env.REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY!.trim())
    .update(
      instanceId
        ? `reviewrouter:gitlab:webhook:v2:${instanceId}:${projectId}`
        : `reviewrouter:gitlab:webhook:v1:${projectId}`,
      "utf8",
    )
    .digest("hex");
}

export function verifyGitLabWebhookSecret(input: {
  projectId: string;
  instanceId?: string | undefined;
  provided: unknown;
  env?: Readonly<Record<string, string | undefined>>;
}): boolean {
  if (
    typeof input.provided !== "string" ||
    !/^[a-f0-9]{64}$/u.test(input.provided)
  )
    return false;
  const expected = deriveGitLabWebhookSecret(
    input.projectId,
    input.env,
    input.instanceId,
  );
  return timingSafeEqual(
    Buffer.from(expected, "hex"),
    Buffer.from(input.provided, "hex"),
  );
}
