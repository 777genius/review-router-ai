import {
  GitLabInstanceError,
  gitLabInstanceId,
} from "../../domain/gitlab-instance-registry";
import type { GitLabInstanceRegistryPort } from "../ports/gitlab-instance-registry-port";

/** GitLab application ids and secrets are printable tokens without spaces. */
const oauthCredential = /^[\x21-\x7e]{8,256}$/u;

export async function registerGitLabInstanceApp(
  input: {
    readonly url: string;
    readonly ownerUserId: string;
    readonly clientId: string;
    readonly clientSecret: string;
  },
  dependencies: {
    /** Verifies the instance over the network. */
    readonly resolveInstance: (url: string) => Promise<{ baseUrl: string }>;
    readonly registry: GitLabInstanceRegistryPort;
  },
): Promise<{ readonly instanceId: string; readonly baseUrl: string }> {
  const clientId = input.clientId.trim();
  const clientSecret = input.clientSecret.trim();
  if (!oauthCredential.test(clientId) || !oauthCredential.test(clientSecret))
    throw new GitLabInstanceError("gitlab_instance_app_invalid");
  const { baseUrl } = await dependencies.resolveInstance(input.url);
  const instanceId = gitLabInstanceId(baseUrl);
  await dependencies.registry.saveApp({
    instanceId,
    baseUrl,
    ownerUserId: input.ownerUserId,
    clientId,
    clientSecret,
  });
  return { instanceId, baseUrl };
}
