import { type GitLabInstance } from "@reviewrouter/shared/scm";
/**
 * Project-owned publication identities. The caller must persist its own
 * selected-project admission and a durable attempt before invoking mutations.
 * An uncertain mutation must be reconciled, never automatically repeated.
 */
export class GitLabProjectServiceAccounts {
  constructor(
    private readonly oauthToken: string,
    private readonly instance: GitLabInstance,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
  ) {
    if (!oauthToken.trim() || oauthToken !== oauthToken.trim()) {
      throw new Error("gitlab_service_account_token_required");
    }
  }

  async createAccount(input: {
    readonly projectId: string;
    readonly username: string;
  }): Promise<{ readonly accountId: string }> {
    const project = numericId(input.projectId);
    if (!/^reviewrouter_[a-f0-9]{16,32}$/u.test(input.username)) {
      throw new Error("gitlab_service_account_name_invalid");
    }
    const value = await this.mutate(`/projects/${project}/service_accounts`, {
      name: "ReviewRouter",
      username: input.username,
    });
    if (
      !isObject(value) ||
      value.name !== "ReviewRouter" ||
      value.username !== input.username
    ) {
      throw new Error("gitlab_service_account_repair_required");
    }
    return { accountId: responseId(value) };
  }

  async addDeveloper(input: {
    readonly projectId: string;
    readonly accountId: string;
  }): Promise<void> {
    const project = numericId(input.projectId);
    const account = numericId(input.accountId);
    const value = await this.mutate(`/projects/${project}/members`, {
      user_id: Number(account),
      access_level: 30,
    });
    if (
      !isObject(value) ||
      value.id !== Number(account) ||
      value.access_level !== 30
    ) {
      throw new Error("gitlab_service_account_repair_required");
    }
  }

  async createToken(input: {
    readonly projectId: string;
    readonly accountId: string;
    readonly name: string;
    readonly expiresAt: string;
    readonly now: Date;
  }): Promise<{ readonly tokenId: string; readonly token: string }> {
    const project = numericId(input.projectId);
    const account = numericId(input.accountId);
    if (!/^ReviewRouter [A-Za-z0-9_-]{8,64}$/u.test(input.name)) {
      throw new Error("gitlab_service_account_name_invalid");
    }
    const expiry = new Date(`${input.expiresAt}T00:00:00.000Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/u.test(input.expiresAt) ||
      !Number.isFinite(expiry.getTime()) ||
      expiry.toISOString().slice(0, 10) !== input.expiresAt ||
      !Number.isFinite(input.now.getTime()) ||
      expiry.getTime() <= input.now.getTime() ||
      expiry.getTime() > input.now.getTime() + 90 * 86_400_000
    ) {
      throw new Error("gitlab_service_account_expiry_invalid");
    }
    const value = await this.mutate(
      `/projects/${project}/service_accounts/${account}/personal_access_tokens`,
      { name: input.name, scopes: ["api"], expires_at: input.expiresAt },
    );
    if (
      !isObject(value) ||
      typeof value.token !== "string" ||
      !value.token ||
      value.token.length > 16_384 ||
      value.user_id !== Number(account) ||
      value.active !== true ||
      value.revoked !== false ||
      value.expires_at !== input.expiresAt ||
      !Array.isArray(value.scopes) ||
      value.scopes.length !== 1 ||
      value.scopes[0] !== "api"
    ) {
      throw new Error("gitlab_service_account_repair_required");
    }
    return { tokenId: responseId(value), token: value.token };
  }

  /** Caller must durably record the exact token and mutation before revoking. */
  async revokeToken(input: {
    readonly projectId: string;
    readonly accountId: string;
    readonly tokenId: string;
  }): Promise<void> {
    const project = numericId(input.projectId);
    const account = numericId(input.accountId);
    const token = numericId(input.tokenId);
    let response: Response;
    try {
      response = await this.instance.fetch(
        `${this.instance.apiUrl}/projects/${project}/service_accounts/${account}/personal_access_tokens/${token}`,
        {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${this.oauthToken}`,
            Accept: "application/json",
          },
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
        },
      );
    } catch {
      // Even a lost response may mean GitLab already revoked the token.
      throw new Error("gitlab_service_account_repair_required");
    }
    // 404 and other responses are not proof of the expected token's state.
    if (response.status !== 204)
      throw new Error("gitlab_service_account_repair_required");
  }

  /** GitLab refuses a rate-limited request before acting, so it may be sent again. */
  private async mutate(path: string, body: unknown): Promise<unknown> {
    for (let attempt = 0; ; attempt += 1) {
      const response = await this.send(path, body);
      if (response.status !== 429 || attempt === rateLimitRetries)
        return this.accepted(response);
      await response.body?.cancel();
      await this.sleep(retryDelayMs(response.headers.get("retry-after")));
    }
  }

  private async send(path: string, body: unknown): Promise<Response> {
    let response: Response;
    try {
      response = await this.instance.fetch(`${this.instance.apiUrl}${path}`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${this.oauthToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new Error("gitlab_service_account_repair_required");
    }
    return response;
  }

  private async accepted(response: Response): Promise<unknown> {
    // Provider errors can contain sensitive details. A timeout, server error,
    // or unparseable successful response has an unknown external outcome.
    if (!response.ok) {
      if (response.status >= 500 || response.status === 408) {
        throw new Error("gitlab_service_account_repair_required");
      }
      throw new Error(`gitlab_service_account_api_error_${response.status}`);
    }
    try {
      const text = await response.text();
      if (!text || text.length > 65_536) throw new Error("invalid");
      return JSON.parse(text) as unknown;
    } catch {
      throw new Error("gitlab_service_account_repair_required");
    }
  }
}

const rateLimitRetries = 2;
const maximumRetryDelayMs = 10_000;

/** GitLab limits service account creation per minute; a web request cannot wait longer. */
function retryDelayMs(retryAfter: string | null): number {
  const seconds = Number(retryAfter);
  return Number.isFinite(seconds) && seconds > 0
    ? Math.min(seconds * 1_000, maximumRetryDelayMs)
    : maximumRetryDelayMs;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function numericId(value: string): string {
  if (
    !/^[1-9][0-9]{0,15}$/u.test(value) ||
    !Number.isSafeInteger(Number(value))
  ) {
    throw new Error("gitlab_service_account_id_invalid");
  }
  return value;
}

function responseId(value: unknown): string {
  if (
    !isObject(value) ||
    !Number.isSafeInteger(value.id) ||
    Number(value.id) <= 0
  ) {
    throw new Error("gitlab_service_account_repair_required");
  }
  return String(value.id);
}
