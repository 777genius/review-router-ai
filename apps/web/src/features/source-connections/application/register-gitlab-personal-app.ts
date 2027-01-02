/** PATs exist only in this request's stack and outbound authorization headers. */
export type GitLabAppRegistrationResult =
  | "saved"
  | "registration_existing"
  | "registration_unknown"
  | "registration_refused"
  | "registration_token_invalid"
  | "registration_manual_required"
  | "registration_absent";

export interface GitLabAppRegistrationStore {
  reserve(
    externalUserId: string,
  ): Promise<
    | { readonly kind: "winner"; readonly attemptId: string }
    | { readonly kind: "existing" }
    | { readonly kind: "uncertain" }
  >;
  readAttempt(): Promise<{
    readonly id: string;
    readonly externalUserId: string;
    readonly status: string;
  } | null>;
  finish(
    attemptId: string,
    app: { readonly clientId: string; readonly clientSecret: string },
  ): Promise<void>;
  recover(attemptId: string, clientId: string): Promise<void>;
  mark(attemptId: string, status: "failed" | "unknown"): Promise<void>;
}

const credential = /^[\x21-\x7e]{8,256}$/u;
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const userId = (value: unknown): string | null =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? String(value)
    : null;

export function gitLabRegistrationName(attemptId: string): string {
  return `ReviewRouter ${attemptId}`;
}

export async function registerGitLabPersonalApp(
  input: {
    readonly baseUrl: string;
    readonly callbackUrl: string;
    readonly token: string;
    readonly action: "create" | "reconcile";
    readonly recoveryClientId?: string;
  },
  deps: {
    readonly fetch: typeof fetch;
    readonly store: GitLabAppRegistrationStore;
    /** Recheck live policy immediately before the write, outside any transaction. */
    readonly assertEnabled: () => void;
  },
): Promise<GitLabAppRegistrationResult> {
  if (!credential.test(input.token)) return "registration_token_invalid";
  const request = async (path: string, init?: RequestInit) =>
    deps.fetch(`${input.baseUrl}/api/v4/${path}`, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
      headers: {
        "PRIVATE-TOKEN": input.token,
        Accept: "application/json",
        ...init?.headers,
      },
    });
  let externalUserId: string;
  try {
    const response = await request("user");
    if (!response.ok) {
      await response.body?.cancel();
      return "registration_token_invalid";
    }
    const owner = record(await response.json());
    const id = userId(owner.id);
    // bot=false is required, not inferred from a username or missing metadata.
    if (id === null || owner.bot !== false) return "registration_token_invalid";
    const tokenResponse = await request("personal_access_tokens/self");
    if (!tokenResponse.ok) {
      await tokenResponse.body?.cancel();
      return "registration_token_invalid";
    }
    const token = record(await tokenResponse.json());
    if (
      userId(token.user_id) !== id ||
      token.active !== true ||
      token.revoked !== false ||
      !Array.isArray(token.scopes) ||
      !token.scopes.includes("api") ||
      typeof token.expires_at !== "string" ||
      !Number.isFinite(Date.parse(token.expires_at)) ||
      Date.parse(`${token.expires_at}T23:59:59Z`) <= Date.now()
    )
      return "registration_token_invalid";
    const versionResponse = await request("version");
    if (!versionResponse.ok) {
      await versionResponse.body?.cancel();
      return "registration_refused";
    }
    const version = record(await versionResponse.json()).version;
    if (
      typeof version !== "string" ||
      !/^\d+\.\d+\./u.test(version) ||
      Number(version.split(".")[0]) < 19
    )
      return "registration_refused";
    externalUserId = id;
  } catch {
    return "registration_token_invalid";
  }

  if (input.action === "reconcile") {
    const attempt = await deps.store.readAttempt();
    if (
      attempt === null ||
      attempt.externalUserId !== externalUserId ||
      !["reserved", "unknown"].includes(attempt.status)
    )
      return "registration_manual_required";
    // A manually registered replacement is acceptable only if the original
    // name is absent and this owner can see the exact client and callback.
    const recoveryId = input.recoveryClientId?.trim();
    if (recoveryId && !credential.test(recoveryId))
      return "registration_manual_required";
    let original: string | undefined;
    let replacement: string | undefined;
    try {
      for (let page = 1; page <= 10; page++) {
        const response = await request(
          `user/applications?per_page=100&page=${page}`,
        );
        if (!response.ok) {
          await response.body?.cancel();
          return "registration_unknown";
        }
        const apps: unknown = await response.json();
        if (!Array.isArray(apps)) return "registration_unknown";
        for (const entry of apps) {
          const app = record(entry);
          const name = app.application_name ?? app.name;
          if (
            typeof name !== "string" ||
            typeof app.application_id !== "string"
          )
            return "registration_unknown";
          const named = name === gitLabRegistrationName(attempt.id);
          if (!named && (!recoveryId || recoveryId !== app.application_id))
            continue;
          if (
            app.callback_url !== input.callbackUrl ||
            app.confidential !== true ||
            !credential.test(app.application_id)
          )
            return "registration_unknown";
          if (named) {
            if (original) return "registration_unknown";
            original = app.application_id;
          } else replacement = app.application_id;
        }
        // The user applications endpoint may return the full array without
        // pagination headers. Only accept a positively identified app then.
        const next = response.headers.get("x-next-page");
        if (!next) {
          const clientId = original ?? replacement;
          if (clientId) {
            deps.assertEnabled();
            await deps.store.recover(attempt.id, clientId);
            return "registration_manual_required";
          }
          return next === "" ? "registration_absent" : "registration_unknown";
        }
        if (next !== String(page + 1)) return "registration_unknown";
      }
    } catch {
      /* A read failure never proves that the external app is absent. */
    }
    return "registration_unknown";
  }

  deps.assertEnabled();
  const reservation = await deps.store.reserve(externalUserId);
  if (reservation.kind === "existing") return "registration_existing";
  if (reservation.kind === "uncertain") return "registration_unknown";
  const attemptId = reservation.attemptId;
  try {
    deps.assertEnabled();
  } catch {
    await deps.store.mark(attemptId, "failed");
    return "registration_refused";
  }
  // From this point any exception means the write may have happened. Never retry it.
  try {
    const response = await request("user/applications", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        name: gitLabRegistrationName(attemptId),
        redirect_uri: input.callbackUrl,
        confidential: "true",
        scopes: "api read_api",
      }),
    });
    if ([400, 401, 403, 404, 405, 422, 429].includes(response.status)) {
      await response.body?.cancel();
      await deps.store.mark(attemptId, "failed");
      return "registration_refused";
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("registration_write_unknown");
    }
    const app = record(await response.json());
    const scopes =
      typeof app.scopes === "string" ? app.scopes.split(/\s+/u) : app.scopes;
    if (
      typeof app.application_id !== "string" ||
      !credential.test(app.application_id) ||
      typeof app.secret !== "string" ||
      !credential.test(app.secret) ||
      app.callback_url !== input.callbackUrl ||
      app.confidential !== true ||
      app.application_name !== gitLabRegistrationName(attemptId) ||
      (scopes !== undefined &&
        (!Array.isArray(scopes) ||
          scopes.length !== 2 ||
          !scopes.includes("api") ||
          !scopes.includes("read_api")))
    )
      throw new Error("registration_response_unknown");
    await deps.store.finish(attemptId, {
      clientId: app.application_id,
      clientSecret: app.secret,
    });
    return "saved";
  } catch {
    await deps.store.mark(attemptId, "unknown");
    return "registration_unknown";
  }
}
