import { type GitLabInstance } from "@reviewrouter/shared/scm";
import { gitLabWebhookInstanceId } from "../../domain/gitlab-instance-registry";
/** Configure the project's ReviewRouter MR webhook using the existing OAuth grant. */
export class GitLabProjectReviewWebhook {
  constructor(
    private readonly oauthToken: string,
    private readonly assertCurrent: () => Promise<void>,
    private readonly instance: GitLabInstance,
  ) {
    if (!oauthToken || oauthToken !== oauthToken.trim())
      throw new Error("gitlab_webhook_credential_invalid");
  }

  async ensure(input: {
    projectId: string;
    url: string;
    secret: string;
    signal: AbortSignal;
    beforeCreate(): Promise<void>;
    afterEnsure(): Promise<void>;
  }): Promise<void> {
    if (
      !/^[1-9][0-9]{0,15}$/u.test(input.projectId) ||
      !Number.isSafeInteger(Number(input.projectId)) ||
      !/^[a-f0-9]{64}$/u.test(input.secret)
    )
      throw new Error("gitlab_webhook_setup_invalid");
    const url = new URL(input.url);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== this.webhookPath(input.projectId)
    )
      throw new Error("gitlab_webhook_setup_invalid");
    const matches: number[] = [];
    let complete = false;
    for (let page = 1; page <= 5; page++) {
      const response = await this.request(
        "GET",
        `/projects/${input.projectId}/hooks?per_page=100&page=${page}`,
        input.signal,
      );
      const entries = (await response.json()) as unknown;
      if (!Array.isArray(entries) || entries.length > 100)
        throw new Error("gitlab_webhook_setup_unavailable");
      for (const entry of entries) {
        if (!entry || typeof entry !== "object" || Array.isArray(entry))
          throw new Error("gitlab_webhook_setup_unavailable");
        const row = entry as Record<string, unknown>;
        if (row.url === input.url) {
          if (
            typeof row.id !== "number" ||
            !Number.isSafeInteger(row.id) ||
            row.id <= 0
          )
            throw new Error("gitlab_webhook_setup_unavailable");
          matches.push(row.id);
        }
      }
      if (entries.length < 100) {
        complete = true;
        break;
      }
    }
    if (!complete || matches.length > 1)
      throw new Error("gitlab_webhook_setup_repair_required");
    if (matches.length === 0) {
      input.signal.throwIfAborted();
      await input.beforeCreate();
      input.signal.throwIfAborted();
    }
    const path = `/projects/${input.projectId}/hooks${matches.length ? `/${matches[0]}` : ""}`;
    const response = await this.request(
      matches.length ? "PUT" : "POST",
      path,
      input.signal,
      {
        url: input.url,
        token: input.secret,
        merge_requests_events: true,
        push_events: false,
        enable_ssl_verification: true,
      },
    );
    const value = (await response.json()) as unknown;
    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      (value as Record<string, unknown>).url !== input.url ||
      typeof (value as Record<string, unknown>).id !== "number" ||
      !Number.isSafeInteger((value as { id: number }).id) ||
      (value as { id: number }).id <= 0 ||
      (value as Record<string, unknown>).merge_requests_events !== true ||
      (value as Record<string, unknown>).push_events !== false ||
      (value as Record<string, unknown>).enable_ssl_verification !== true
    )
      throw new Error("gitlab_webhook_setup_unavailable");
    await input.afterEnsure();
  }

  private webhookPath(projectId: string): string {
    const instanceId = gitLabWebhookInstanceId(this.instance.baseUrl);
    return instanceId
      ? `/webhooks/gitlab/i/${instanceId}/${projectId}`
      : `/webhooks/gitlab/${projectId}`;
  }

  private async request(
    method: string,
    path: string,
    signal: AbortSignal,
    body?: unknown,
  ): Promise<Response> {
    signal.throwIfAborted();
    await this.assertCurrent();
    signal.throwIfAborted();
    let response: Response;
    try {
      response = await this.instance.fetch(`${this.instance.apiUrl}${path}`, {
        method,
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]),
        headers: {
          Authorization: `Bearer ${this.oauthToken}`,
          Accept: "application/json",
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (!response.ok) throw new Error();
    } catch {
      throw new Error("gitlab_webhook_setup_unavailable");
    }
    await this.assertCurrent();
    signal.throwIfAborted();
    return response;
  }
}
