import { describe, expect, it, vi } from "vitest";
import {
  gitLabRegistrationName,
  registerGitLabPersonalApp,
  type GitLabAppRegistrationStore,
} from "./register-gitlab-personal-app";

const input = {
  baseUrl: "https://gitlab.example.test",
  callbackUrl: "https://reviewrouter.example.test/callback",
  token: "TEST_temporary_personal_token",
  action: "create" as const,
};
function fixture(
  options: {
    bot?: boolean;
    scopes?: string[];
    fail?: "network" | "provider" | "save";
    existing?: boolean;
    uncertain?: boolean;
    applications?: unknown[];
  } = {},
) {
  const store: GitLabAppRegistrationStore = {
    reserve: vi.fn<GitLabAppRegistrationStore["reserve"]>(async () =>
      options.existing
        ? { kind: "existing" }
        : options.uncertain
          ? { kind: "uncertain" }
          : { kind: "winner", attemptId: "TEST-attempt-id" },
    ),
    finish: vi.fn(async () => {
      if (options.fail === "save")
        throw new Error("synthetic database failure");
    }),
    readAttempt: vi.fn(async () => ({
      id: "TEST-attempt-id",
      externalUserId: "42",
      status: "unknown",
    })),
    mark: vi.fn(async () => {}),
    recover: vi.fn(async () => {}),
  };
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/version"))
      return Response.json({ version: "19.7.0-ee" });
    if (path.endsWith("/user"))
      return Response.json({ id: 42, bot: options.bot ?? false });
    if (path.endsWith("/personal_access_tokens/self"))
      return Response.json({
        user_id: 42,
        active: true,
        revoked: false,
        scopes: options.scopes ?? ["api"],
        expires_at: "2099-01-01",
      });
    if (init?.method === "POST") {
      if (options.fail === "network")
        throw new TypeError("synthetic response loss");
      if (options.fail === "provider")
        return new Response(null, { status: 403 });
      return Response.json(
        {
          application_id: "TEST-client-id",
          secret: "TEST-client-secret",
          callback_url: input.callbackUrl,
          confidential: true,
          application_name: gitLabRegistrationName("TEST-attempt-id"),
        },
        { status: 201 },
      );
    }
    return Response.json(options.applications ?? [], {
      headers: { "x-next-page": "" },
    });
  });
  return { store, fetch, assertEnabled: vi.fn() };
}
describe("temporary personal GitLab application registration", () => {
  it("creates one confidential personal app with the server callback and discards PAT before saving", async () => {
    const deps = fixture();
    expect(await registerGitLabPersonalApp(input, deps)).toBe("saved");
    expect(deps.store.reserve).toHaveBeenCalledWith("42");
    const writes = deps.fetch.mock.calls.filter(
      ([, init]) => init?.method === "POST",
    );
    expect(writes).toHaveLength(1);
    expect(
      new URLSearchParams(writes[0]![1]!.body as URLSearchParams).get("scopes"),
    ).toBe("api read_api");
    expect(
      new URLSearchParams(writes[0]![1]!.body as URLSearchParams).get(
        "confidential",
      ),
    ).toBe("true");
    expect(deps.store.finish).toHaveBeenCalledWith("TEST-attempt-id", {
      clientId: "TEST-client-id",
      clientSecret: "TEST-client-secret",
    });
    expect(
      JSON.stringify(vi.mocked(deps.store.finish).mock.calls),
    ).not.toContain(input.token);
  });
  it.each([{ bot: true }, { scopes: ["read_api"] }])(
    "refuses unsuitable tokens before reserving or writing: %s",
    async (options) => {
      const deps = fixture(options);
      expect(await registerGitLabPersonalApp(input, deps)).toBe(
        "registration_token_invalid",
      );
      expect(deps.store.reserve).not.toHaveBeenCalled();
      expect(
        deps.fetch.mock.calls.some(([, init]) => init?.method === "POST"),
      ).toBe(false);
    },
  );
  it.each(["network", "save"] as const)(
    "never retries an ambiguous %s outcome",
    async (fail) => {
      const deps = fixture({ fail });
      expect(await registerGitLabPersonalApp(input, deps)).toBe(
        "registration_unknown",
      );
      expect(
        deps.fetch.mock.calls.filter(([, init]) => init?.method === "POST"),
      ).toHaveLength(1);
      expect(deps.store.mark).toHaveBeenCalledWith(
        "TEST-attempt-id",
        "unknown",
      );
    },
  );
  it("permits a fresh manual attempt after a confirmed provider denial", async () => {
    const deps = fixture({ fail: "provider" });
    expect(await registerGitLabPersonalApp(input, deps)).toBe(
      "registration_refused",
    );
    expect(deps.store.mark).toHaveBeenCalledWith("TEST-attempt-id", "failed");
  });
  it.each([
    { existing: true, result: "registration_existing" },
    { uncertain: true, result: "registration_unknown" },
  ])(
    "does not write on duplicate or reusable registration: %s",
    async ({ result, ...options }) => {
      const deps = fixture(options);
      expect(await registerGitLabPersonalApp(input, deps)).toBe(result);
      expect(
        deps.fetch.mock.calls.some(([, init]) => init?.method === "POST"),
      ).toBe(false);
    },
  );
  it("reconciles a lost response without creating again or treating concurrent absence as permission to retry", async () => {
    const deps = fixture();
    expect(
      await registerGitLabPersonalApp({ ...input, action: "reconcile" }, deps),
    ).toBe("registration_absent");
    expect(deps.store.mark).not.toHaveBeenCalled();
    expect(
      deps.fetch.mock.calls.some(([, init]) => init?.method === "POST"),
    ).toBe(false);
  });
  it("pins manual secret recovery to the exact owner, attempt, client and callback", async () => {
    const deps = fixture();
    deps.fetch.mockImplementation(async (url) => {
      if (String(url).endsWith("/version"))
        return Response.json({ version: "19.7.0-ee" });
      if (String(url).endsWith("/user"))
        return Response.json({ id: 42, bot: false });
      if (String(url).endsWith("/personal_access_tokens/self"))
        return Response.json({
          user_id: 42,
          active: true,
          revoked: false,
          scopes: ["api"],
          expires_at: "2099-01-01",
        });
      return Response.json([
        {
          application_name: gitLabRegistrationName("TEST-attempt-id"),
          application_id: "TEST-client-id",
          callback_url: input.callbackUrl,
          confidential: true,
        },
      ]);
    });
    expect(
      await registerGitLabPersonalApp({ ...input, action: "reconcile" }, deps),
    ).toBe("registration_manual_required");
    expect(deps.store.recover).toHaveBeenCalledWith(
      "TEST-attempt-id",
      "TEST-client-id",
    );
  });

  const replacement = {
    application_id: "TEST-replacement-client",
    application_name: "Existing ReviewRouter",
    confidential: true,
    callback_url: input.callbackUrl,
  };
  const request = {
    ...input,
    action: "reconcile" as const,
    recoveryClientId: replacement.application_id,
  };
  it("allows an explicitly selected personal client after the original is absent, without creating another", async () => {
    const deps = fixture({ applications: [replacement] });
    expect(await registerGitLabPersonalApp(request, deps)).toBe(
      "registration_manual_required",
    );
    expect(deps.store.recover).toHaveBeenCalledWith(
      "TEST-attempt-id",
      replacement.application_id,
    );
    expect(
      deps.fetch.mock.calls.some(([, init]) => init?.method === "POST"),
    ).toBe(false);
  });
  it.each([
    { callback_url: "https://wrong.example.test/callback" },
    { confidential: false },
    { application_id: "TEST-not-selected" },
  ])("does not pin a mismatched manual recovery %s", async (change) => {
    const deps = fixture({ applications: [{ ...replacement, ...change }] });
    await registerGitLabPersonalApp(request, deps);
    expect(deps.store.recover).not.toHaveBeenCalled();
  });
  it("requires the same external owner even if the selected client can be read", async () => {
    const deps = fixture({ applications: [replacement] });
    vi.mocked(deps.store.readAttempt).mockResolvedValue({
      id: "TEST-attempt-id",
      externalUserId: "43",
      status: "unknown",
    });
    await registerGitLabPersonalApp(request, deps);
    expect(deps.store.recover).not.toHaveBeenCalled();
  });
  it("prefers the named original and refuses ambiguous duplicate matches", async () => {
    const original = {
      ...replacement,
      application_name: gitLabRegistrationName("TEST-attempt-id"),
      application_id: "TEST-original-id",
    };
    const deps = fixture({ applications: [replacement, original] });
    await registerGitLabPersonalApp(request, deps);
    expect(deps.store.recover).toHaveBeenCalledWith(
      "TEST-attempt-id",
      original.application_id,
    );
    const ambiguous = fixture({
      applications: [replacement, original, original],
    });
    await registerGitLabPersonalApp(request, ambiguous);
    expect(ambiguous.store.recover).not.toHaveBeenCalled();
  });
});
