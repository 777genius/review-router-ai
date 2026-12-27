// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderSetupView } from "../../application/provider-setup-model";
import {
  inheritWorkspaceDefaultProviderAction,
  saveProviderRosterAction,
} from "../../adapters/actions/provider-setup-actions";
import { createProviderProfileAction } from "../../adapters/actions/provider-profile-actions";
import {
  ProviderSetupDialog,
  type ProviderSetupDialogProps,
} from "./provider-setup-dialog-shell";
import { providerSetupQueryKeys } from "../../adapters/outbound-http/provider-setup-api";
import {
  apiKeyProviders,
  type ProviderModelCatalogSnapshot,
} from "@reviewrouter/features-review-providers";
import {
  ProviderModelCatalogProvider,
  GatewayModelAccountsProvider,
  type GatewayModelAccountsApi,
} from "../../../account-gateway/ui";
import { BulkProviderSetupAction } from "./repository-selection";
import {
  ProviderLine,
  providerLineCopy,
  type ProviderLineSummary,
} from "./provider-line";
import {
  RepositorySelectionCheckbox,
  RepositorySelectionProvider,
} from "../../../repository/ui";
import type {
  AccountsPage,
  AccountsResult,
} from "../../../account-gateway/public";

const routerMocks = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: routerMocks.refresh }),
}));
vi.mock("../../adapters/actions/provider-secret-check-actions", () => ({
  checkProviderRepositorySecretClientAction: vi.fn(async () => ({
    status: "missing",
  })),
}));
vi.mock("../../adapters/actions/provider-setup-actions", () => ({
  inheritWorkspaceDefaultProviderAction: vi.fn(),
  saveProviderRosterAction: vi.fn(),
}));
vi.mock("../../adapters/actions/provider-profile-actions", () => ({
  createProviderProfileAction: vi.fn(),
}));
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  },
);

const selection = (profileId: string) => ({
  profileId,
  agenticContext: true,
  fastMode: false,
  requiredHealthy: true,
});
const claudeProfile = (id: string, label: string, isDefault = false) => ({
  id,
  label,
  model: "opus",
  authMode: "claude_code_oauth" as const,
  credentialKind: "user_ci_secret" as const,
  gatewayBindingId: null,
  isDefault,
  decision: { allowed: true as const },
  refusedRepositoryCount: 0,
});

let view: ProviderSetupView;

beforeEach(() => {
  routerMocks.refresh.mockClear();
  view = {
    workspaceId: "workspace_1",
    target: "repositories",
    repositories: [
      {
        id: "repo_1",
        fullName: "acme/widget",
        source: "workspace",
        selection: null,
        useDefault: { allowed: true },
      },
    ],
    defaultSelection: selection("profile_default"),
    profiles: [
      claudeProfile("profile_default", "Team Claude", true),
      claudeProfile("profile_other", "Second Claude"),
    ],
    sources: [],
    viewerIsAdmin: true,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => view }) as Response),
  );
  vi.mocked(saveProviderRosterAction).mockResolvedValue({
    status: "saved",
    results: [],
  });
  vi.mocked(saveProviderRosterAction).mockResolvedValue({
    status: "saved",
    results: [
      {
        repositoryId: "repo_1",
        fullName: "acme/widget",
        status: "applied",
      },
    ],
  });
  vi.mocked(inheritWorkspaceDefaultProviderAction).mockResolvedValue({
    status: "saved",
    results: [],
  });
  vi.mocked(createProviderProfileAction).mockResolvedValue({
    status: "saved",
    created: true,
  });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  cleanup();
});

const repositoryTarget: ProviderSetupDialogProps["target"] = {
  kind: "repository",
  repository: {
    id: "repo_1",
    fullName: "acme/widget",
    visibility: "private",
    canManageCredentials: true,
    effective: {
      authMode: "claude_code_oauth",
      credentialKind: "user_ci_secret",
    },
    secretGuidance: null,
    organizationLogin: null,
    organizationSecretPolicy: null,
    rotatingEnabled: false,
  },
};

function renderDialog(
  target: ProviderSetupDialogProps["target"],
  props: Partial<ProviderSetupDialogProps> = {},
  catalog?: {
    snapshots: readonly ProviderModelCatalogSnapshot[];
    api: NonNullable<
      import("react").ComponentProps<typeof ProviderModelCatalogProvider>["api"]
    >;
  },
  gateway?: { api: GatewayModelAccountsApi },
  client: QueryClient = new QueryClient(),
) {
  const content = (
    <ProviderSetupDialog
      workspaceId="workspace_1"
      target={target}
      triggerLabel="Change provider"
      mutationsEnabled
      modelOptions={[]}
      gatewayAccounts={{
        status: "ok",
        value: { accounts: [], profiles: [], nextCursor: null },
      }}
      agentProfileOptions={[]}
      {...props}
    />
  );
  const gatewayContent = gateway ? (
    <GatewayModelAccountsProvider
      scope="viewer:workspace:workspace_1"
      api={gateway.api}
    >
      {content}
    </GatewayModelAccountsProvider>
  ) : (
    content
  );
  render(
    <QueryClientProvider client={client}>
      {catalog ? (
        <ProviderModelCatalogProvider
          snapshots={catalog.snapshots}
          api={catalog.api}
        >
          {gatewayContent}
        </ProviderModelCatalogProvider>
      ) : (
        gatewayContent
      )}
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Change provider" }));
  return client;
}

/** Selects the provider option whose row shows the text. */
async function choose(text: string | RegExp): Promise<void> {
  const label = (await screen.findByText(text)).closest("label")!;
  fireEvent.click(label.querySelector('[role="radio"]')!);
}

function apiSources(): ProviderSetupView["sources"] {
  return [
    {
      key: "gateway_binding",
      credentialKind: "gateway_binding",
      authMode: "codex_account_gateway",
      decision: { allowed: true },
    },
    ...apiKeyProviders.map((provider) => ({
      key: `user_ci_secret:${provider.directAuthMode}` as const,
      credentialKind: "user_ci_secret" as const,
      authMode: provider.directAuthMode,
      decision: { allowed: true as const },
    })),
  ];
}

/** Existing source/setup cases describe one row; match it inside the current complete-roster request. */
function singletonRosterExpectation(input: Readonly<Record<string, unknown>>) {
  const { provider, settings, target, ...rest } = input;
  const partial = (value: unknown) =>
    typeof value === "object" && value !== null && "asymmetricMatch" in value
      ? value
      : expect.objectContaining(value as Record<string, unknown>);
  const scope = target as
    | { kind: string; repositoryIds?: readonly string[] }
    | undefined;
  return {
    ...rest,
    ...(scope
      ? {
          target:
            scope.kind === "repositories" && scope.repositoryIds
              ? {
                  kind: "repositories",
                  repositories: scope.repositoryIds.map((repositoryId) => ({
                    repositoryId,
                    expectedVersion: null,
                  })),
                }
              : target,
        }
      : {}),
    ...(provider !== undefined || settings !== undefined
      ? {
          reviewers: [
            expect.objectContaining({
              ...(provider !== undefined
                ? {
                    provider: partial(provider),
                  }
                : {}),
              ...(settings !== undefined
                ? {
                    settings: partial(settings),
                  }
                : {}),
            }),
          ],
        }
      : {}),
  };
}

async function chooseSelect(label: string, name: string | RegExp) {
  if (label === "Provider") {
    fireEvent.click(await screen.findByRole("radio", { name }));
    return;
  }
  fireEvent.click(
    await screen.findByRole("combobox", { name: new RegExp(`^${label}\\b`) }),
  );
  const option = await screen.findByRole("option", { name });
  fireEvent.mouseMove(option);
  fireEvent.click(option);
}

function gatewayFixture(): AccountsResult<AccountsPage> {
  return {
    status: "ok",
    value: {
      nextCursor: "more-accounts",
      profiles: [
        {
          id: "openrouter-profile",
          label: "OpenRouter",
          protocol: "openai-responses",
          availability: "enabled",
          authKind: "api_key",
          provider: "openrouter",
          models: ["openai/account-model"],
          connection: {
            provider: "openrouter",
            planLabel: "API",
            regionLabel: "Global",
            completionInputKind: "none",
            limitsContract: "none",
            modelSettings: [
              {
                modelId: "openai/account-model",
                reasoning: { allowed: ["medium"], default: "medium" },
                fast: null,
                tools: { allowed: ["function"], default: "function" },
              },
            ],
          },
        },
      ],
      accounts: [
        {
          connectionId: "connection-1",
          label: "Selected account",
          profileId: "openrouter-profile",
          profileLabel: "OpenRouter",
          state: "active",
          gatewayRevision: 1,
          mirrorRevision: 1,
          binding: {
            id: "binding-1",
            revision: 1,
            state: "active",
            fencePending: false,
          },
        },
      ],
    },
  };
}

describe("ProviderSetupDialog", () => {
  it("offers only connected account setup for GitLab with an inherited secret", async () => {
    if (repositoryTarget.kind !== "repository")
      throw new Error("Invalid fixture");
    view = { ...view, gatewayOnly: true };
    renderDialog(
      {
        kind: "repository",
        repository: { ...repositoryTarget.repository, provider: "gitlab" },
      },
      { initialStep: "credentials" },
    );
    expect(await screen.findByText(/Connect a Gateway account/)).toBeTruthy();
    expect(screen.getByText(/review merge requests/)).toBeTruthy();
    expect(screen.queryByText(/Add secret|a key or a subscription/)).toBeNull();
  });

  it("saves a reusable provider without claiming repository readiness and focuses its next step", async () => {
    view = { ...view, target: "workspace", sources: apiSources() };
    renderDialog({ kind: "workspace" }, { mode: "add" });
    await chooseSelect("Provider", "OpenRouter");
    fireEvent.click(screen.getByRole("radio", { name: "GitHub Secrets" }));
    fireEvent.click(screen.getByRole("button", { name: "Add provider" }));
    const heading = await screen.findByRole("heading", {
      name: "Provider saved",
    });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(routerMocks.refresh).not.toHaveBeenCalled();
    expect(createProviderProfileAction).toHaveBeenCalledOnce();
    expect(saveProviderRosterAction).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        /Each repository still needs its workflow and connection ready/,
      ),
    ).toBeTruthy();
    const next = screen.getByRole("link", { name: "Finish repository setup" });
    const url = new URL(next.getAttribute("href")!, "https://example.test");
    expect(url.searchParams.get("workspace")).toBe("workspace_1");
    expect(url.searchParams.get("section")).toBe("repositories");
    expect(url.searchParams.has("repository")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("refreshes provider reads without reloading the dashboard when the profile already exists", async () => {
    view = { ...view, target: "workspace", sources: apiSources() };
    vi.mocked(createProviderProfileAction).mockResolvedValue({
      status: "saved",
      created: false,
    });
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    renderDialog(
      { kind: "workspace" },
      { mode: "add" },
      undefined,
      undefined,
      client,
    );
    await chooseSelect("Provider", "OpenRouter");
    fireEvent.click(screen.getByRole("radio", { name: "GitHub Secrets" }));
    fireEvent.click(screen.getByRole("button", { name: "Add provider" }));

    expect(
      await screen.findByText("This provider is already in the list."),
    ).toBeTruthy();
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: providerSetupQueryKeys.workspace("workspace_1"),
    });
    expect(routerMocks.refresh).not.toHaveBeenCalled();
  });

  it.each([
    {
      id: "codex" as const,
      label: "Codex",
      source: "repository_rotating" as const,
      authMode: "codex_subscription_oauth_rotating" as const,
      copy: /Codex session \(auth.json\)/,
    },
    {
      id: "claude-code" as const,
      label: "Claude Code",
      source: "user_ci_secret:claude_code_oauth" as const,
      authMode: "claude_code_oauth" as const,
      copy: /Claude Code subscription token/,
    },
  ])(
    "offers $label by name with separate subscription storage and preserves its exact GitHub contract",
    async ({ id, label, source, authMode, copy }) => {
      view = {
        ...view,
        sources: [
          ...apiSources(),
          {
            key: source,
            credentialKind:
              id === "codex" ? "repository_rotating" : "user_ci_secret",
            authMode,
            decision: { allowed: true },
          },
        ],
        gatewaySetupProviders: ["codex", "claude-code"],
      };
      renderDialog(repositoryTarget);
      await choose("Add a new provider");
      await chooseSelect("Provider", label);
      expect(
        screen.getByRole("radiogroup", { name: "Credential storage" }),
      ).toBeTruthy();
      const storage = screen.getAllByRole("radio", {
        name: /^(ReviewRouter|GitHub Secrets)$/,
      });
      expect(storage[0]).toBe(
        screen.getByRole("radio", { name: "ReviewRouter" }),
      );
      expect(storage[1]).toBe(
        screen.getByRole("radio", { name: "GitHub Secrets" }),
      );
      expect(storage[0]?.getAttribute("aria-checked")).toBe(
        id === "codex" ? "true" : "false",
      );
      if (id === "claude-code") {
        expect(storage[0]?.getAttribute("aria-disabled")).toBe("true");
        expect(
          screen.getByRole("radiogroup", { name: "Claude authentication" }),
        ).toBeTruthy();
      }
      expect(screen.queryByLabelText("API key")).toBeNull();
      expect(screen.getAllByText(copy).length).toBeGreaterThan(0);
      if (id === "codex") {
        // Without personal connections the dialog links to Connections.
        const connections = new URL(
          screen
            .getByRole("link", { name: "Connect account" })
            .getAttribute("href")!,
          "https://example.test",
        );
        expect(connections.pathname).toBe("/dashboard/setup");
        expect(connections.searchParams.has("keyProvider")).toBe(false);
        fireEvent.click(storage[1]!);
      } else {
        expect(
          screen.queryByRole("link", { name: "Connect account" }),
        ).toBeNull();
      }
      fireEvent.click(
        screen.getByRole("button", { name: "Use for this repository" }),
      );
      await waitFor(() =>
        expect(saveProviderRosterAction).toHaveBeenCalledWith(
          expect.objectContaining(
            singletonRosterExpectation({
              provider: expect.objectContaining({
                kind: "new",
                credential:
                  id === "codex"
                    ? { kind: "repository_rotating", repositoryId: "repo_1" }
                    : { kind: "user_ci_secret", authMode: "claude_code_oauth" },
              }),
            }),
          ),
        ),
      );
    },
  );

  it("keeps central Claude OAuth unavailable even when Gateway advertises that profile", async () => {
    const fixture = gatewayFixture();
    if (fixture.status !== "ok") throw new Error("fixture unavailable");
    const profile = fixture.value.profiles[0]!;
    profile.id = "anthropic-claude-oauth-messages-v1";
    profile.authKind = "oauth";
    profile.provider = "claude";
    profile.label = "Claude Code";
    profile.connection = {
      ...profile.connection!,
      provider: "anthropic",
      modelSettings: [
        {
          modelId: profile.models[0]!,
          reasoning: null,
          fast: null,
          tools: { allowed: ["function"], default: "function" },
        },
      ],
    };
    fixture.value.accounts[0]!.profileId = profile.id;
    fixture.value.nextCursor = null;
    view = {
      ...view,
      sources: [
        ...apiSources(),
        {
          key: "user_ci_secret:claude_code_oauth",
          credentialKind: "user_ci_secret",
          authMode: "claude_code_oauth",
          decision: { allowed: true },
        },
      ],
      gatewaySetupProviders: ["claude-code"],
    };
    renderDialog(repositoryTarget, { gatewayAccounts: fixture });
    await choose("Add a new provider");
    await chooseSelect("Provider", "Claude Code");
    expect(screen.queryByRole("combobox", { name: /^Account\b/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "Connect account" })).toBeNull();
    const reviewRouter = screen.getByRole("radio", { name: "ReviewRouter" });
    expect(reviewRouter.getAttribute("aria-disabled")).toBe("true");
    expect(
      screen
        .getByRole("radio", { name: "GitHub Secrets" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    fireEvent.click(
      screen.getByRole("button", { name: "Use for this repository" }),
    );
    await waitFor(() =>
      expect(saveProviderRosterAction).toHaveBeenCalledWith(
        expect.objectContaining(
          singletonRosterExpectation({
            provider: expect.objectContaining({
              credential: {
                kind: "user_ci_secret",
                authMode: "claude_code_oauth",
              },
            }),
          }),
        ),
      ),
    );
  });

  it("keeps Claude subscription on the user-owned OAuth secret even when a managed Anthropic key is installed", async () => {
    view = {
      ...view,
      sources: [
        ...apiSources(),
        {
          key: "user_ci_secret:claude_code_oauth",
          credentialKind: "user_ci_secret",
          authMode: "claude_code_oauth",
          decision: { allowed: true },
        },
        {
          key: "user_ci_secret:claude_code_api_key",
          credentialKind: "user_ci_secret",
          authMode: "claude_code_api_key",
          decision: { allowed: true },
        },
        {
          key: "managed_api_key:claude_code_api_key",
          credentialKind: "managed_api_key",
          authMode: "claude_code_api_key",
          decision: { allowed: true },
          managedKey: {
            uploaded: true,
            installedRepositoryIds: ["repo_1"],
            install: { allowed: true },
          },
        },
      ],
    };
    renderDialog(repositoryTarget);
    await choose("Add a new provider");
    await chooseSelect("Provider", "Claude Code");
    fireEvent.click(screen.getByRole("radio", { name: "Claude subscription" }));
    expect(
      screen
        .getByRole("radio", { name: "GitHub Secrets" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    fireEvent.click(
      screen.getByRole("button", { name: "Use for this repository" }),
    );
    await waitFor(() =>
      expect(saveProviderRosterAction).toHaveBeenCalledWith(
        expect.objectContaining(
          singletonRosterExpectation({
            provider: expect.objectContaining({
              credential: {
                kind: "user_ci_secret",
                authMode: "claude_code_oauth",
              },
            }),
          }),
        ),
      ),
    );
  });

  it("resumes Claude ReviewRouter key setup with the API key, not subscription OAuth", async () => {
    view = {
      ...view,
      sources: [
        ...apiSources(),
        {
          key: "user_ci_secret:claude_code_oauth",
          credentialKind: "user_ci_secret",
          authMode: "claude_code_oauth",
          decision: { allowed: true },
        },
        {
          key: "managed_api_key:claude_code_api_key",
          credentialKind: "managed_api_key",
          authMode: "claude_code_api_key",
          decision: { allowed: true },
          managedKey: {
            uploaded: true,
            installedRepositoryIds: ["repo_1"],
            install: { allowed: true },
          },
        },
      ],
    };
    renderDialog(repositoryTarget, {
      initialIntent: {
        provider: "claude-code",
        storage: "reviewrouter",
        workspaceId: "workspace_1",
        repositoryIds: ["repo_1"],
      },
    });
    await screen.findByRole("radio", { name: "Anthropic API key" });
    expect(
      screen
        .getByRole("radio", { name: "Anthropic API key" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(
      screen
        .getByRole("radio", { name: "ReviewRouter" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(
      screen
        .getByRole("radio", { name: "Claude subscription" })
        .getAttribute("aria-checked"),
    ).toBe("false");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Install key and use for this repository",
      }),
    );
    await waitFor(() =>
      expect(saveProviderRosterAction).toHaveBeenCalledWith(
        expect.objectContaining(
          singletonRosterExpectation({
            provider: expect.objectContaining({
              credential: {
                kind: "managed_api_key",
                authMode: "claude_code_api_key",
              },
            }),
          }),
        ),
      ),
    );
  });

  it("resumes a Claude API key in GitHub Secrets without switching to subscription", async () => {
    view = {
      ...view,
      sources: [
        ...apiSources(),
        {
          key: "user_ci_secret:claude_code_oauth",
          credentialKind: "user_ci_secret",
          authMode: "claude_code_oauth",
          decision: { allowed: true },
        },
        {
          key: "user_ci_secret:claude_code_api_key",
          credentialKind: "user_ci_secret",
          authMode: "claude_code_api_key",
          decision: { allowed: true },
        },
      ],
    };
    renderDialog(repositoryTarget, {
      initialIntent: {
        provider: "claude-code",
        storage: "github_secrets",
        claudeMethod: "api_key",
        workspaceId: "workspace_1",
        repositoryIds: ["repo_1"],
      },
    });
    await screen.findByRole("radio", { name: "Anthropic API key" });
    expect(
      screen
        .getByRole("radio", { name: "Anthropic API key" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(
      screen
        .getByRole("radio", { name: "Claude subscription" })
        .getAttribute("aria-checked"),
    ).toBe("false");
    fireEvent.click(
      screen.getByRole("button", { name: "Use for this repository" }),
    );
    await waitFor(() =>
      expect(saveProviderRosterAction).toHaveBeenCalledWith(
        expect.objectContaining(
          singletonRosterExpectation({
            provider: expect.objectContaining({
              credential: {
                kind: "user_ci_secret",
                authMode: "claude_code_api_key",
              },
            }),
          }),
        ),
      ),
    );
  });

  it("selects Anthropic API-key auth without creating a second Claude provider", async () => {
    view = {
      ...view,
      target: "repositories",
      sources: [
        ...apiSources(),
        {
          key: "user_ci_secret:claude_code_oauth",
          credentialKind: "user_ci_secret",
          authMode: "claude_code_oauth",
          decision: { allowed: true },
        },
        {
          key: "user_ci_secret:claude_code_api_key",
          credentialKind: "user_ci_secret",
          authMode: "claude_code_api_key",
          decision: { allowed: true },
        },
      ],
    };
    renderDialog(repositoryTarget);
    await choose("Add a new provider");
    await chooseSelect("Provider", "Claude Code");
    expect(
      screen.getByRole("radio", { name: "Claude subscription" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Anthropic API key" }));
    expect(
      screen
        .getByRole("radio", { name: "GitHub Secrets" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(
      screen
        .getByRole("radio", { name: "ReviewRouter" })
        .getAttribute("aria-disabled"),
    ).toBe("true");
    fireEvent.click(
      screen.getByRole("button", { name: "Use for this repository" }),
    );
    await waitFor(() =>
      expect(saveProviderRosterAction).toHaveBeenCalledWith(
        expect.objectContaining(
          singletonRosterExpectation({
            provider: expect.objectContaining({
              kind: "new",
              credential: {
                kind: "user_ci_secret",
                authMode: "claude_code_api_key",
              },
            }),
          }),
        ),
      ),
    );
  });

  it("keeps ReviewRouter encrypted-key custody in Claude repository-selection links", async () => {
    view = {
      ...view,
      target: "workspace",
      sources: [
        ...apiSources(),
        {
          key: "user_ci_secret:claude_code_oauth",
          credentialKind: "user_ci_secret",
          authMode: "claude_code_oauth",
          decision: { allowed: true },
        },
        {
          key: "managed_api_key:claude_code_api_key",
          credentialKind: "managed_api_key",
          authMode: "claude_code_api_key",
          decision: { allowed: true },
          managedKey: {
            uploaded: true,
            installedRepositoryIds: ["repo_1"],
            install: { allowed: true },
          },
        },
      ],
    };
    renderDialog({ kind: "workspace" }, { mode: "add" });
    await chooseSelect("Provider", "Claude Code");
    fireEvent.click(screen.getByRole("radio", { name: "Anthropic API key" }));
    fireEvent.click(screen.getByRole("radio", { name: "ReviewRouter" }));
    const link = screen.getByRole("link", {
      name: "Choose repositories for key installation",
    });
    const target = new URL(link.getAttribute("href")!, "https://example.test");
    expect(target.searchParams.get("keyProvider")).toBe("claude-code");
    expect(target.searchParams.get("keyStorage")).toBe("reviewrouter");
    expect(target.searchParams.get("keyClaudeMethod")).toBe("api_key");
    expect(
      screen
        .getByRole("radio", { name: "Claude subscription" })
        .getAttribute("aria-checked"),
    ).toBe("false");
  });

  it("stores an Anthropic API key encrypted through the existing managed-key delivery without enabling subscription custody", async () => {
    const managed = {
      key: "managed_api_key:claude_code_api_key" as const,
      credentialKind: "managed_api_key" as const,
      authMode: "claude_code_api_key" as const,
      decision: { allowed: true as const },
      managedKey: {
        uploaded: false,
        installedRepositoryIds: [] as string[],
        install: { allowed: true as const },
      },
    };
    view = {
      ...view,
      sources: [
        ...apiSources(),
        {
          key: "user_ci_secret:claude_code_oauth",
          credentialKind: "user_ci_secret",
          authMode: "claude_code_oauth",
          decision: { allowed: true },
        },
        {
          key: "user_ci_secret:claude_code_api_key",
          credentialKind: "user_ci_secret",
          authMode: "claude_code_api_key",
          decision: { allowed: true },
        },
        managed,
      ],
    };
    const requests: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === "/api/dashboard/provider-keys/apply") {
          requests.push(
            JSON.parse(String(init?.body)) as Record<string, unknown>,
          );
          managed.managedKey.uploaded = true;
          managed.managedKey.installedRepositoryIds = ["repo_1"];
          return {
            ok: true,
            json: async () => ({
              results: [
                {
                  repositoryId: "repo_1",
                  repositoryFullName: "acme/widget",
                  status: "applied",
                },
              ],
            }),
          } as Response;
        }
        return { ok: true, json: async () => view } as Response;
      }),
    );
    renderDialog(repositoryTarget);
    await choose("Add a new provider");
    await chooseSelect("Provider", "Claude Code");
    fireEvent.click(screen.getByRole("radio", { name: "Anthropic API key" }));
    fireEvent.click(screen.getByRole("radio", { name: "ReviewRouter" }));
    expect(
      screen
        .getByRole("radio", { name: "ReviewRouter" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(screen.queryByRole("link", { name: "Connect account" })).toBeNull();
    const field = await screen.findByLabelText(/^Claude Code API key/);
    fireEvent.change(field, {
      target: { value: "sk-ant-api03-synthetic-offline-key" },
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Install key and use for this repository",
      }),
    );
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toEqual({
      workspaceId: "workspace_1",
      providerType: "anthropic",
      apiKey: "sk-ant-api03-synthetic-offline-key",
      repositoryIds: ["repo_1"],
    });
    await waitFor(() =>
      expect(saveProviderRosterAction).toHaveBeenCalledWith(
        expect.objectContaining(
          singletonRosterExpectation({
            provider: expect.objectContaining({
              credential: {
                kind: "managed_api_key",
                authMode: "claude_code_api_key",
              },
            }),
          }),
        ),
      ),
    );
    expect(
      screen.queryByDisplayValue("sk-ant-api03-synthetic-offline-key"),
    ).toBeNull();
  });

  it("keeps ReviewRouter as the chosen default when enrollment is unavailable instead of switching custody", async () => {
    view = {
      ...view,
      target: "workspace",
      sources: apiSources(),
      gatewaySetupProviders: [],
    };
    renderDialog({ kind: "workspace" }, { mode: "add" });
    await chooseSelect("Provider", "OpenRouter");
    const reviewrouter = screen.getByRole("radio", { name: "ReviewRouter" });
    expect(reviewrouter.getAttribute("aria-checked")).toBe("true");
    expect(reviewrouter.getAttribute("aria-disabled")).toBe("true");
    expect(
      screen
        .getByRole("radio", { name: "GitHub Secrets" })
        .getAttribute("aria-checked"),
    ).toBe("false");
    expect(screen.getByRole("button", { name: "Add provider" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(createProviderProfileAction).not.toHaveBeenCalled();
  });

  it.each([
    "workspace",
    "personal",
    "personal-denied",
    "fenced",
    "disabled",
    "source-denied",
    "profile-unavailable",
  ] as const)(
    "separates existing Codex binding use from disabled enrollment (%s)",
    async (scenario) => {
      const fixture = gatewayFixture();
      if (fixture.status !== "ok") throw new Error("fixture unavailable");
      const profile = fixture.value.profiles[0]!;
      profile.id = "openai-codex-oauth-responses-v1";
      profile.label = "Codex";
      profile.provider = "codex";
      profile.authKind = "oauth";
      profile.connection = {
        ...profile.connection!,
        provider: "openai",
        methods: [{ kind: "browser", create: false, reconnect: false }],
      };
      if (scenario === "profile-unavailable")
        profile.availability = "deployment_configuration_required";
      const account = fixture.value.accounts[0]!;
      account.profileId = profile.id;
      account.profileLabel = profile.label;
      account.modelCatalog = {
        status: "snapshot",
        source: "codex",
        fetchedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        models: profile.models,
      };
      if (scenario === "personal" || scenario === "personal-denied")
        account.origin = "personal";
      if (scenario === "disabled") account.state = "disabled";
      if (scenario === "fenced") account.binding!.fencePending = true;
      fixture.value.nextCursor = null;
      view = {
        ...view,
        target: "workspace",
        gatewaySetupProviders: [],
        sources: apiSources().map((source) =>
          source.key === "gateway_binding"
            ? {
                ...source,
                decision:
                  scenario === "source-denied"
                    ? { allowed: false, reason: "workspace_admin_required" }
                    : { allowed: true },
                personalAccountDecision:
                  scenario === "personal-denied"
                    ? { allowed: false, reason: "workspace_admin_required" }
                    : { allowed: true },
              }
            : source,
        ),
      };
      renderDialog(
        { kind: "workspace" },
        { mode: "add", gatewayAccounts: fixture },
      );
      const option = await screen.findByRole("radio", { name: /^Codex/u });
      const allowed = scenario === "workspace" || scenario === "personal";
      expect(option.getAttribute("aria-disabled")).toBe(
        allowed ? null : "true",
      );
      if (!allowed) {
        expect(createProviderProfileAction).not.toHaveBeenCalled();
        return;
      }
      fireEvent.click(option);
      expect(
        screen
          .getByRole("radio", { name: "ReviewRouter" })
          .getAttribute("aria-checked"),
      ).toBe("true");
      await screen.findByRole("combobox", { name: "Model" });
      fireEvent.click(screen.getByRole("button", { name: "Add provider" }));
      await waitFor(() =>
        expect(createProviderProfileAction).toHaveBeenCalledWith(
          expect.objectContaining({
            credential: {
              kind: "gateway_binding",
              bindingId: "binding-1",
              gatewayProfileRef: profile.id,
            },
          }),
        ),
      );
      expect(profile.connection.methods).toEqual([
        { kind: "browser", create: false, reconnect: false },
      ]);
    },
  );

  it.each([false, true])(
    "installs the GitHub key through the existing batch API before assignment (partial first attempt: %s)",
    async (partialFirstAttempt) => {
      const repositories = [
        { id: "repo_1", fullName: "acme/widget" },
        { id: "repo_2", fullName: "acme/service" },
      ];
      const managed = {
        key: "managed_api_key:openrouter_api_key" as const,
        credentialKind: "managed_api_key" as const,
        authMode: "openrouter_api_key" as const,
        decision: { allowed: true as const },
        managedKey: {
          uploaded: false,
          installedRepositoryIds: [] as string[],
          install: { allowed: true as const },
        },
      };
      view = {
        ...view,
        repositories: repositories.map((repository) => ({
          ...repository,
          source: "none",
          selection: null,
          useDefault: { allowed: true },
        })),
        sources: [...apiSources(), managed],
      };
      const applyRequests: Record<string, unknown>[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string, init?: RequestInit) => {
          if (url === "/api/dashboard/provider-keys/apply") {
            applyRequests.push(
              JSON.parse(String(init?.body)) as Record<string, unknown>,
            );
            const partial = partialFirstAttempt && applyRequests.length === 1;
            managed.managedKey.uploaded = true;
            managed.managedKey.installedRepositoryIds = partial
              ? ["repo_1"]
              : ["repo_1", "repo_2"];
            return {
              ok: true,
              json: async () => ({
                results: repositories.map((repository, index) => ({
                  repositoryId: repository.id,
                  repositoryFullName: repository.fullName,
                  status: partial && index === 1 ? "denied" : "applied",
                  ...(partial && index === 1
                    ? { errorReason: "repository_access_denied" }
                    : {}),
                })),
              }),
            } as Response;
          }
          return { ok: true, json: async () => view } as Response;
        }),
      );
      vi.mocked(saveProviderRosterAction).mockResolvedValue({
        status: "saved",
        results: repositories.map((repository) => ({
          repositoryId: repository.id,
          fullName: repository.fullName,
          status: "applied",
        })),
      });
      renderDialog(
        { kind: "repositories", repositories },
        {
          initialIntent: {
            provider: "openrouter",
            storage: "github_secrets",
            workspaceId: "workspace_1",
            repositoryIds: repositories.map((repository) => repository.id),
          },
        },
      );
      const key = await screen.findByLabelText(/^OpenRouter API key/);
      expect(
        screen
          .getByRole("radio", { name: "Install for me" })
          .getAttribute("aria-checked"),
      ).toBe("true");
      expect(applyRequests).toHaveLength(0);
      fireEvent.change(key, {
        target: { value: "synthetic-single-entry-key" },
      });
      fireEvent.click(
        screen.getByRole("button", {
          name: "Install key and use for 2 repositories",
        }),
      );
      if (partialFirstAttempt) {
        await screen.findByText(/Provider settings have not been changed/);
        expect(saveProviderRosterAction).not.toHaveBeenCalled();
        expect(
          screen.getByText(/The key is installed in 1 of 2 repositories/),
        ).toBeTruthy();
        expect(
          screen.queryByDisplayValue("synthetic-single-entry-key"),
        ).toBeNull();
        expect(applyRequests).toHaveLength(1);
        fireEvent.click(
          screen.getByRole("button", {
            name: "Install key and use for 2 repositories",
          }),
        );
      }
      await waitFor(() =>
        expect(saveProviderRosterAction).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining(
            singletonRosterExpectation({
              target: {
                kind: "repositories",
                repositoryIds: ["repo_1", "repo_2"],
              },
              provider: expect.objectContaining({
                credential: {
                  kind: "managed_api_key",
                  authMode: "openrouter_api_key",
                },
              }),
            }),
          ),
        ),
      );
      expect(applyRequests[0]).toEqual({
        workspaceId: "workspace_1",
        providerType: "openrouter",
        apiKey: "synthetic-single-entry-key",
        repositoryIds: ["repo_1", "repo_2"],
      });
      if (partialFirstAttempt)
        expect(applyRequests[1]).toEqual({
          workspaceId: "workspace_1",
          providerType: "openrouter",
          repositoryIds: ["repo_1", "repo_2"],
        });
      expect(
        await screen.findByText("The key is installed in all 2 repositories."),
      ).toBeTruthy();
      expect(
        screen.queryByDisplayValue("synthetic-single-entry-key"),
      ).toBeNull();
    },
  );

  it("starts a new API provider with the available storage when GitHub Secrets is denied", async () => {
    view = {
      ...view,
      target: "workspace",
      gatewaySetupProviders: ["openrouter"],
      sources: apiSources().map((source) =>
        source.key === "user_ci_secret:openrouter_api_key"
          ? {
              ...source,
              decision: { allowed: false, reason: "workspace_admin_required" },
            }
          : source,
      ),
    };
    renderDialog({ kind: "workspace" }, { mode: "add" });
    await chooseSelect("Provider", "OpenRouter");
    expect(
      screen
        .getByRole("radio", { name: "ReviewRouter" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(screen.getByRole("link", { name: "Connect account" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add provider" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(createProviderProfileAction).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "keeps an explicit unavailable storage intent visible without saving (alternative available: %s)",
    async (alternativeAvailable) => {
      view = {
        ...view,
        target: "workspace",
        gatewaySetupProviders: alternativeAvailable ? ["openrouter"] : [],
        sources: apiSources().map((source) =>
          source.key === "user_ci_secret:openrouter_api_key"
            ? {
                ...source,
                decision: {
                  allowed: false,
                  reason: "workspace_admin_required",
                },
              }
            : source,
        ),
      };
      renderDialog(
        { kind: "workspace" },
        {
          mode: "add",
          initialIntent: {
            provider: "openrouter",
            storage: "github_secrets",
            workspaceId: "workspace_1",
            repositoryIds: [],
          },
        },
      );
      const github = await screen.findByRole("radio", {
        name: "GitHub Secrets",
      });
      expect(github.getAttribute("aria-checked")).toBe("true");
      expect(github.getAttribute("aria-disabled")).toBe("true");
      expect(
        screen.getByRole("button", { name: "Add provider" }),
      ).toHaveProperty("disabled", true);
      expect(createProviderProfileAction).not.toHaveBeenCalled();
      expect(saveProviderRosterAction).not.toHaveBeenCalled();
    },
  );

  it("starts Add provider empty and keeps tuning on selections, not model-only profile creation", async () => {
    view = { ...view, target: "workspace", sources: apiSources() };
    renderDialog({ kind: "workspace" }, { mode: "add" });
    expect(
      (await screen.findByRole("radio", { name: "OpenRouter" })).getAttribute(
        "aria-checked",
      ),
    ).toBe("false");
    expect(screen.queryByLabelText("Model", { exact: true })).toBeNull();
    expect(
      screen.queryByRole("radiogroup", { name: "Key storage" }),
    ).toBeNull();
    expect(
      screen.queryByRole("checkbox", { name: /Read related files/ }),
    ).toBeNull();
    await chooseSelect("Provider", "OpenRouter");
    const storage = screen.getAllByRole("radio", {
      name: /^(ReviewRouter|GitHub Secrets)$/,
    });
    expect(storage[0]).toBe(
      screen.getByRole("radio", { name: "ReviewRouter" }),
    );
    expect(storage[1]).toBe(
      screen.getByRole("radio", { name: "GitHub Secrets" }),
    );
    expect(storage[0]?.getAttribute("aria-checked")).toBe("true");
    expect(storage[0]?.getAttribute("aria-disabled")).toBe("true");
    expect(screen.queryByLabelText("Model", { exact: true })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "GitHub Secrets" }));
    expect(screen.getByLabelText("Model", { exact: true })).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: /^Account\b/ })).toBeNull();
    expect(
      screen.queryByRole("checkbox", { name: /Read related files/ }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Use as workspace default/ }),
    );
    expect(
      screen.getByRole("checkbox", { name: /Read related files/ }),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Model", { exact: true }), {
      target: { value: "" },
    });
    expect(
      screen.queryByRole("checkbox", { name: /Read related files/ }),
    ).toBeNull();
    expect(screen.getByLabelText("Model", { exact: true })).toBeTruthy();
  });

  it.each(["denied", "unavailable"] as const)(
    "does not confuse %s accounts with an empty inventory",
    async (status) => {
      view = {
        ...view,
        sources: apiSources(),
        gatewaySetupProviders: ["openrouter"],
      };
      renderDialog(repositoryTarget, {
        gatewayAccounts: { status },
        initialIntent: {
          provider: "openrouter",
          storage: "reviewrouter",
          workspaceId: "workspace_1",
          repositoryIds: ["repo_1"],
        },
      });
      expect(
        await screen.findByText(
          status === "denied"
            ? "Account access is unavailable. Check this workspace's access before continuing."
            : "Could not load the account list.",
        ),
      ).toBeTruthy();
      expect(
        screen.queryByRole("link", { name: "Connect account" }),
      ).toBeNull();
      expect(screen.queryByText("Model and review settings")).toBeNull();
    },
  );

  it("does not announce no accounts for an incomplete page with no matches", async () => {
    view = {
      ...view,
      sources: apiSources(),
      gatewaySetupProviders: ["openrouter"],
    };
    renderDialog(repositoryTarget, {
      gatewayAccounts: {
        status: "ok",
        value: { accounts: [], profiles: [], nextCursor: "next-page" },
      },
      initialIntent: {
        provider: "openrouter",
        storage: "reviewrouter",
        workspaceId: "workspace_1",
        repositoryIds: ["repo_1"],
      },
    });
    expect(
      await screen.findByText(/No matching accounts on this page/),
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Connect account" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: /^Account\b/ })).toBeNull();
    expect(screen.queryByText("Model and review settings")).toBeNull();
  });

  it("requires an explicit account choice while more inventory remains and does not exhaust other pages", async () => {
    view = {
      ...view,
      sources: apiSources(),
      gatewaySetupProviders: ["openrouter"],
    };
    renderDialog(repositoryTarget, {
      gatewayAccounts: gatewayFixture(),
      initialIntent: {
        provider: "openrouter",
        storage: "reviewrouter",
        workspaceId: "workspace_1",
        repositoryIds: ["repo_1"],
      },
    });
    expect(
      (await screen.findByRole("combobox", { name: /^Account\b/ })).textContent,
    ).toContain("Choose an account");
    expect(screen.queryByText("Model and review settings")).toBeNull();
    await chooseSelect("Account", /^Selected account/);
    expect(await screen.findByRole("combobox", { name: "Model" })).toBeTruthy();
    expect(
      screen.getByRole("combobox", { name: /^Review depth/ }).textContent,
    ).toContain("Medium");
    expect(screen.queryByRole("checkbox", { name: /^Fast mode/ })).toBeNull();
    expect(
      screen.getByRole("checkbox", { name: /^Read related files/ }),
    ).toBeTruthy();
    await chooseSelect("Provider", "MiMo Token Plan");
    fireEvent.click(screen.getByRole("radio", { name: "GitHub Secrets" }));
    expect(screen.queryByRole("combobox", { name: /^Account\b/ })).toBeNull();
    expect(
      screen.getByRole("combobox", { name: /^Review depth/ }).textContent,
    ).toContain("High");
  });

  it("shows public model names, recommendations and pricing for ReviewRouter storage while rejecting unavailable account choices", async () => {
    view = {
      ...view,
      sources: apiSources(),
      gatewaySetupProviders: ["openrouter"],
    };
    const fixture = gatewayFixture();
    if (fixture.status !== "ok") throw new Error("fixture unavailable");
    fixture.value.nextCursor = null;
    renderDialog(repositoryTarget, {
      gatewayAccounts: fixture,
      modelOptions: [
        {
          provider: "openrouter",
          value: "openai/account-model",
          label: "Public account model",
          badge: "FREE RECOMMENDED" as const,
          description: "128K context · $0 / $0 per 1M tokens",
        },
        {
          provider: "openrouter",
          value: "other/unavailable",
          label: "Another public model",
          description: "200K context",
        },
      ],
      initialIntent: {
        provider: "openrouter",
        storage: "reviewrouter",
        workspaceId: "workspace_1",
        repositoryIds: ["repo_1"],
      },
    });
    fireEvent.click(await screen.findByRole("combobox", { name: "Model" }));
    expect(
      await screen.findByText("128K context · $0 / $0 per 1M tokens"),
    ).toBeTruthy();
    expect(screen.getAllByText("FREE RECOMMENDED").length).toBeGreaterThan(0);
    expect(
      screen
        .getByRole("option", { name: /Another public model/ })
        .getAttribute("aria-disabled"),
    ).toBe("true");
    expect(
      screen.getByText("200K context Unavailable for this account."),
    ).toBeTruthy();
  });

  it("allows a catalog-admitted routing model through its exact Gateway account while keeping direct GitHub routing disabled", async () => {
    const fixture = gatewayFixture();
    if (fixture.status !== "ok") throw new Error("fixture unavailable");
    const routingId = "openrouter/catalog-route";
    const profile = fixture.value.profiles[0]!;
    profile.models = [routingId];
    profile.connection!.modelSettings = [
      { ...profile.connection!.modelSettings[0]!, modelId: routingId },
    ];
    fixture.value.nextCursor = null;
    const snapshots: ProviderModelCatalogSnapshot[] = (
      ["codex", "claude", "openrouter"] as const
    ).map((providerKind) => ({
      providerKind,
      models:
        providerKind === "openrouter"
          ? [routingId, "openrouter/not-admitted"].map((id) => ({
              id,
              name: id,
              textInput: true,
              textOutput: true,
              toolCalling: true,
              contextTokens: 128000,
              pricing: null,
            }))
          : [],
      source: providerKind === "openrouter" ? "openrouter" : "models.dev",
      fetchedAt: Date.now(),
      lastAttemptAt: Date.now(),
      state: "fresh",
      error: null,
      refresh: "cached",
    }));
    view = {
      ...view,
      sources: apiSources(),
      gatewaySetupProviders: ["openrouter"],
    };
    renderDialog(
      repositoryTarget,
      {
        gatewayAccounts: fixture,
        initialIntent: {
          provider: "openrouter",
          storage: "reviewrouter",
          workspaceId: "workspace_1",
          repositoryIds: ["repo_1"],
        },
      },
      {
        snapshots,
        api: vi.fn(
          async ({ providerKind }) =>
            snapshots.find(
              (snapshot) => snapshot.providerKind === providerKind,
            )!,
        ),
      },
    );
    const model = await screen.findByRole("combobox", { name: "Model" });
    await waitFor(() => expect(model).toHaveProperty("value", routingId));
    expect(
      screen.getByRole("button", { name: "Use for this repository" }),
    ).toHaveProperty("disabled", false);
    fireEvent.change(model, { target: { value: "openrouter/not-admitted" } });
    expect(
      screen.getByRole("button", { name: "Use for this repository" }),
    ).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("radio", { name: "GitHub Secrets" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Model" }), {
      target: { value: routingId },
    });
    expect(
      screen.getByRole("button", { name: "Use for this repository" }),
    ).toHaveProperty("disabled", true);
    expect(
      screen.getAllByText(
        /This OpenRouter routing model is not supported for reviews/,
      ).length,
    ).toBeGreaterThan(0);
  });

  it("rejects a known disabled direct model while retaining an unknown custom model id", async () => {
    view = { ...view, sources: apiSources() };
    renderDialog(repositoryTarget, {
      modelOptions: [
        {
          provider: "openrouter",
          value: "disabled/model",
          label: "Disabled public model",
          disabled: true,
        },
      ],
      initialIntent: {
        provider: "openrouter",
        storage: "github_secrets",
        workspaceId: "workspace_1",
        repositoryIds: ["repo_1"],
      },
    });
    const input = await screen.findByRole("combobox", { name: "Model" });
    fireEvent.change(input, { target: { value: "disabled/model" } });
    expect(
      screen.getByText(/This model is unavailable for review/),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Use for this repository" }),
    ).toHaveProperty("disabled", true);
    expect(saveProviderRosterAction).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "custom/unknown-model" } });
    expect(
      screen.getByRole("button", { name: "Use for this repository" }),
    ).toHaveProperty("disabled", false);
  });

  it.each(["unknown/model", "disabled/model"])(
    "does not admit a typed %s through the searchable account catalog",
    async (typedModel) => {
      const fixture = gatewayFixture();
      if (fixture.status !== "ok") throw new Error("fixture unavailable");
      fixture.value.nextCursor = null;
      const profile = fixture.value.profiles[0]!;
      profile.models.push("disabled/model");
      profile.connection!.modelSettings = [
        ...profile.connection!.modelSettings,
        { ...profile.connection!.modelSettings[0]!, modelId: "disabled/model" },
      ];
      view = {
        ...view,
        sources: apiSources(),
        gatewaySetupProviders: ["openrouter"],
      };
      renderDialog(repositoryTarget, {
        gatewayAccounts: fixture,
        modelOptions: [
          {
            provider: "openrouter",
            value: "disabled/model",
            label: "Disabled public model",
            disabled: true,
            description: "Tool calling support not confirmed.",
          },
        ],
        initialIntent: {
          provider: "openrouter",
          storage: "reviewrouter",
          workspaceId: "workspace_1",
          repositoryIds: ["repo_1"],
        },
      });
      const input = await screen.findByRole("combobox", { name: "Model" });
      fireEvent.change(input, { target: { value: typedModel } });
      expect(
        screen.getByRole("button", { name: "Use for this repository" }),
      ).toHaveProperty("disabled", true);
      expect(
        screen.getByText(
          typedModel === "disabled/model"
            ? /Choose an available model from the catalog/
            : /model list does not include this model/,
        ),
      ).toBeTruthy();
      expect(saveProviderRosterAction).not.toHaveBeenCalled();
      fireEvent.change(input, { target: { value: "openai/account-model" } });
      expect(
        screen.getByRole("button", { name: "Use for this repository" }),
      ).toHaveProperty("disabled", false);
    },
  );

  it.each([
    {
      id: "glm" as const,
      label: "GLM Coding Plan",
      profileId: "glm-coding-global-responses-apikey-v1",
      authKind: "api_key" as const,
    },
    {
      id: "grok" as const,
      label: "Grok",
      profileId: "grok-subscription-responses-oauth-v1",
      authKind: "oauth" as const,
    },
  ])(
    "preserves the existing $label account path as ReviewRouter-only",
    async ({ id, label, profileId, authKind }) => {
      const fixture = gatewayFixture();
      if (fixture.status !== "ok") throw new Error("fixture unavailable");
      const profile = fixture.value.profiles[0]!;
      profile.id = profileId;
      profile.authKind = authKind;
      profile.provider = "codex";
      profile.label = label;
      profile.connection = { ...profile.connection!, provider: id };
      fixture.value.accounts[0]!.profileId = profileId;
      fixture.value.nextCursor = null;
      view = { ...view, sources: apiSources(), gatewaySetupProviders: [id] };
      renderDialog(repositoryTarget, { gatewayAccounts: fixture });
      await choose("Add a new provider");
      await chooseSelect("Provider", label);
      await screen.findByRole("combobox", { name: "Model" });
      expect(
        screen
          .getByRole("radio", { name: "ReviewRouter" })
          .getAttribute("aria-checked"),
      ).toBe("true");
      expect(
        screen.queryByRole("radio", { name: "GitHub Secrets" }),
      ).toBeNull();
      fireEvent.click(
        screen.getByRole("button", { name: "Use for this repository" }),
      );
      await waitFor(() =>
        expect(saveProviderRosterAction).toHaveBeenCalledWith(
          expect.objectContaining(
            singletonRosterExpectation({
              provider: expect.objectContaining({
                credential: {
                  kind: "gateway_binding",
                  bindingId: "binding-1",
                  gatewayProfileRef: profileId,
                },
              }),
            }),
          ),
        ),
      );
    },
  );

  it("shows NVIDIA as Gateway-owned and requires a saved credential before account creation", async () => {
    const fixture = gatewayFixture();
    if (fixture.status !== "ok") throw new Error("fixture unavailable");
    const profile = fixture.value.profiles[0]!;
    const model = "nvidia/nemotron-3.5-super-vl-120b-a12b";
    profile.id = "nvidia-build-chat-apikey-v1";
    profile.label = "NVIDIA Build";
    profile.provider = "nvidia";
    profile.models = [model];
    profile.connection = {
      ...profile.connection!,
      provider: "nvidia",
      modelSettings: [
        {
          modelId: model,
          reasoning: null,
          fast: null,
          tools: { allowed: ["function"], default: "function" },
        },
      ],
    };
    // This fixture has a discoverable provider profile, but no saved account.
    // A provider catalog alone must not allow repository assignment.
    fixture.value.accounts = [];
    fixture.value.nextCursor = null;
    view = {
      ...view,
      sources: apiSources(),
      gatewaySetupProviders: ["nvidia"],
    };
    renderDialog(repositoryTarget, { gatewayAccounts: fixture });
    await choose("Add a new provider");
    await chooseSelect("Provider", "NVIDIA Build");
    // A discovered NVIDIA profile is not a saved account: the model picker
    // must remain hidden until an authorized connection exists.
    await screen.findByRole("link", { name: "Connect account" });
    expect(screen.queryByRole("combobox", { name: "Model" })).toBeNull();
    expect(
      screen
        .getByRole("radio", { name: "ReviewRouter" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(screen.queryByRole("radio", { name: "GitHub Secrets" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Use for this repository" }),
    ).toHaveProperty("disabled", true);
    expect(saveProviderRosterAction).not.toHaveBeenCalled();
  });

  it("requires an explicit account choice when several matching connections are available", async () => {
    const fixture = gatewayFixture();
    if (fixture.status !== "ok") throw new Error("fixture unavailable");
    fixture.value.accounts.push({
      ...fixture.value.accounts[0]!,
      connectionId: "second-connection",
      label: "Other account",
      binding: { ...fixture.value.accounts[0]!.binding!, id: "second-binding" },
    });
    view = {
      ...view,
      sources: apiSources(),
      gatewaySetupProviders: ["openrouter"],
    };
    renderDialog(repositoryTarget, {
      gatewayAccounts: fixture,
      initialIntent: {
        provider: "openrouter",
        storage: "reviewrouter",
        workspaceId: "workspace_1",
        repositoryIds: ["repo_1"],
      },
    });
    expect(
      (await screen.findByRole("combobox", { name: /^Account\b/ })).textContent,
    ).toContain("Choose an account");
    expect(screen.queryByText("Model and review settings")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Use for this repository" }),
    ).toHaveProperty("disabled", true);
  });

  it("mounts the public catalog refresh for editable model creation and preserves the typed model", async () => {
    view = { ...view, target: "workspace", sources: apiSources() };
    const snapshots: ProviderModelCatalogSnapshot[] = (
      ["codex", "claude", "openrouter"] as const
    ).map((providerKind) => ({
      providerKind,
      models: [],
      source: "local",
      fetchedAt: Date.now(),
      lastAttemptAt: Date.now(),
      state: "fresh",
      error: null,
      refresh: "cached",
    }));
    const api = vi.fn(
      async ({ providerKind }: { providerKind: string }) =>
        snapshots.find((row) => row.providerKind === providerKind)!,
    );
    renderDialog({ kind: "workspace" }, { mode: "add" }, { snapshots, api });
    await chooseSelect("Provider", "OpenRouter");
    fireEvent.click(screen.getByRole("radio", { name: "GitHub Secrets" }));
    const model = screen.getByLabelText("Model", { exact: true });
    fireEvent.change(model, { target: { value: "custom/preserved-model" } });
    fireEvent.click(screen.getByRole("button", { name: "Refresh models" }));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        expect.objectContaining({
          providerKind: "openrouter",
          forceRefresh: true,
        }),
      ),
    );
    expect(model).toHaveProperty("value", "custom/preserved-model");
    expect(saveProviderRosterAction).not.toHaveBeenCalled();
  });

  // get-tok onboarding audit: a Gateway account showed two Refresh models
  // buttons whose statuses contradicted each other.
  it("shows one catalog status for a Gateway account and refreshes both catalogs from it", async () => {
    const fixture = gatewayFixture();
    if (fixture.status !== "ok") throw new Error("fixture unavailable");
    fixture.value.nextCursor = null;
    const profile = fixture.value.profiles[0]!;
    profile.id = "openai-codex-oauth-responses-v1";
    profile.authKind = "oauth";
    profile.provider = "codex";
    profile.connection = { ...profile.connection!, provider: "openai" };
    const account = fixture.value.accounts[0]!;
    account.profileId = profile.id;
    account.modelCatalog = {
      status: "snapshot",
      source: "codex",
      fetchedAt: "2026-10-26T12:00:00Z",
      models: profile.models,
    };
    const snapshots: ProviderModelCatalogSnapshot[] = (
      ["codex", "claude", "openrouter"] as const
    ).map((providerKind) => ({
      providerKind,
      models: [],
      source: "local",
      fetchedAt: Date.now(),
      lastAttemptAt: Date.now(),
      state: "fresh",
      error: null,
      refresh: "cached",
    }));
    const publicApi = vi.fn(
      async ({ providerKind }: { providerKind: string }) =>
        snapshots.find((row) => row.providerKind === providerKind)!,
    );
    const gatewayApi = {
      list: vi.fn<GatewayModelAccountsApi["list"]>().mockResolvedValue(fixture),
      get: vi
        .fn<GatewayModelAccountsApi["get"]>()
        .mockResolvedValue({ status: "ok", value: { account, profile } }),
    };
    view = { ...view, sources: apiSources() };
    renderDialog(
      repositoryTarget,
      { gatewayAccounts: fixture },
      { snapshots, api: publicApi },
      { api: gatewayApi },
    );
    await choose("Add a new provider");
    await chooseSelect("Provider", "Codex");
    await chooseSelect("Account", /^Selected account/);
    const refresh = await screen.findAllByRole("button", {
      name: "Refresh models",
    });
    expect(refresh).toHaveLength(1);
    expect(
      screen.queryByText("Access to these models has not been checked."),
    ).toBeNull();
    fireEvent.click(refresh[0]!);
    await waitFor(() =>
      expect(publicApi).toHaveBeenCalledWith(
        expect.objectContaining({ providerKind: "codex", forceRefresh: true }),
      ),
    );
    await waitFor(() =>
      expect(gatewayApi.get).toHaveBeenCalledWith("binding-1", {
        forceRefresh: true,
      }),
    );
  });

  it.each(["kimi", "openai"] as const)(
    "derives qualified defaults when opening Make default for an unused Gateway %s profile",
    async (provider) => {
      const fixture = gatewayFixture();
      if (fixture.status !== "ok") throw new Error("fixture unavailable");
      const profile = fixture.value.profiles[0]!;
      profile.id =
        provider === "openai"
          ? "openai-codex-oauth-responses-v1"
          : "kimi-profile";
      profile.models = [provider === "kimi" ? "k3-256k" : "codex-model"];
      profile.connection = {
        ...profile.connection!,
        provider,
        modelSettings: [
          {
            modelId: profile.models[0]!,
            reasoning:
              provider === "kimi"
                ? null
                : { allowed: ["medium"], default: "medium" },
            fast: null,
            tools: { allowed: ["function"], default: "function" },
          },
        ],
      };
      fixture.value.accounts[0]!.profileId = profile.id;
      fixture.value.nextCursor = null;
      view = {
        ...view,
        target: "workspace",
        defaultSelection: null,
        profiles: [
          {
            ...claudeProfile("unused", "Unused provider"),
            model: profile.models[0]!,
            authMode: "codex_account_gateway",
            credentialKind: "gateway_binding",
            gatewayBindingId: "binding-1",
            gatewayProfileRef: profile.id,
          },
        ],
        sources: apiSources(),
      };
      renderDialog(
        { kind: "workspace" },
        { initialProfileId: "unused", gatewayAccounts: fixture },
      );
      await screen.findByText("Model and review settings");
      expect(screen.queryByText(/saved, unsupported/)).toBeNull();
      if (provider === "kimi")
        expect(
          screen.queryByRole("combobox", { name: /^Review depth/ }),
        ).toBeNull();
      else
        expect(
          screen.getByRole("combobox", { name: /^Review depth/ }).textContent,
        ).toContain("Medium");
      fireEvent.click(screen.getByRole("button", { name: "Save reviewers" }));
      await waitFor(() =>
        expect(saveProviderRosterAction).toHaveBeenCalledWith(
          expect.objectContaining(
            singletonRosterExpectation({
              reviewers: [
                expect.objectContaining({
                  settings:
                    provider === "kimi"
                      ? {
                          agenticContext: true,
                          fastMode: false,
                          requiredHealthy: true,
                        }
                      : {
                          reasoningEffort: "medium",
                          agenticContext: true,
                          fastMode: false,
                          requiredHealthy: true,
                        },
                }),
              ],
            }),
          ),
        ),
      );
    },
  );

  it("initializes untouched usage from a late exact-account catalog instead of marking synthetic defaults saved", async () => {
    const fixture = gatewayFixture();
    if (fixture.status !== "ok") throw new Error("fixture unavailable");
    const qualified = fixture.value.profiles[0]!;
    const { connection: _connection, ...seed } = qualified;
    void _connection;
    const initial = { ...fixture.value, nextCursor: null, profiles: [seed] };
    view = {
      ...view,
      target: "workspace",
      defaultSelection: null,
      profiles: [
        {
          ...claudeProfile("unused", "Unused provider"),
          model: qualified.models[0]!,
          authMode: "codex_account_gateway",
          credentialKind: "gateway_binding",
          gatewayBindingId: "binding-1",
          gatewayProfileRef: qualified.id,
        },
      ],
      sources: apiSources(),
    };
    type Detail = Awaited<ReturnType<GatewayModelAccountsApi["get"]>>;
    let resolveDetail!: (value: Detail) => void;
    const detail = new Promise<Detail>((resolve) => {
      resolveDetail = resolve;
    });
    const api = {
      list: vi
        .fn<GatewayModelAccountsApi["list"]>()
        .mockResolvedValue({ status: "ok", value: initial }),
      get: vi.fn<GatewayModelAccountsApi["get"]>().mockReturnValue(detail),
    };
    renderDialog(
      { kind: "workspace" },
      {
        initialProfileId: "unused",
        gatewayAccounts: { status: "ok", value: initial },
      },
      undefined,
      { api },
    );
    await screen.findByText("Model and review settings");
    expect(
      screen.queryByRole("combobox", { name: /^Review depth/ }),
    ).toBeNull();
    expect(screen.queryByText(/saved, unsupported/)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Save reviewers" }),
    ).toHaveProperty("disabled", true);
    // The pending read finishes by itself; nothing asks for a refresh.
    expect(
      screen.queryByRole("button", { name: "Refresh accounts" }),
    ).toBeNull();
    await act(async () =>
      resolveDetail({
        status: "ok",
        value: { account: fixture.value.accounts[0]!, profile: qualified },
      }),
    );
    expect(
      (await screen.findByRole("combobox", { name: /^Review depth/ }))
        .textContent,
    ).toContain("Medium");
    expect(screen.queryByText(/saved, unsupported/)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Save reviewers" }),
    ).toHaveProperty("disabled", false);
  });

  it("uses the chosen model's defaults when model-only Gateway creation becomes a default selection", async () => {
    const fixture = gatewayFixture();
    if (fixture.status !== "ok") throw new Error("fixture unavailable");
    const profile = fixture.value.profiles[0]!;
    profile.models.push("second/model");
    profile.connection!.modelSettings = [
      ...profile.connection!.modelSettings,
      {
        modelId: "second/model",
        reasoning: { allowed: ["low"], default: "low" },
        fast: null,
        tools: { allowed: ["function"], default: "function" },
      },
    ];
    fixture.value.nextCursor = null;
    view = {
      ...view,
      target: "workspace",
      sources: apiSources(),
      gatewaySetupProviders: ["openrouter"],
    };
    renderDialog(
      { kind: "workspace" },
      {
        mode: "add",
        gatewayAccounts: fixture,
        initialIntent: {
          provider: "openrouter",
          storage: "reviewrouter",
          workspaceId: "workspace_1",
          repositoryIds: [],
        },
      },
    );
    await chooseSelect("Account", /^Selected account/);
    expect(
      screen.queryByRole("combobox", { name: /^Review depth/ }),
    ).toBeNull();
    await chooseSelect("Model", "second/model");
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Use as workspace default/ }),
    );
    expect(
      screen.getByRole("combobox", { name: /^Review depth/ }).textContent,
    ).toContain("Low");
    fireEvent.click(
      screen.getByRole("button", { name: "Add and make default" }),
    );
    await waitFor(() =>
      expect(saveProviderRosterAction).toHaveBeenCalledWith(
        expect.objectContaining(
          singletonRosterExpectation({
            settings: {
              reasoningEffort: "low",
              fastMode: false,
              agenticContext: true,
            },
            provider: expect.objectContaining({ model: "second/model" }),
          }),
        ),
      ),
    );
  });

  it.each(["narrower depth", "reasoning removed"] as const)(
    "retains explicitly tuned new Gateway settings after %s refresh until corrected",
    async (scenario) => {
      const fixture = gatewayFixture();
      if (fixture.status !== "ok") throw new Error("fixture unavailable");
      const profile = fixture.value.profiles[0]!;
      profile.id = "openai-codex-oauth-responses-v1";
      profile.authKind = "oauth";
      profile.provider = "codex";
      profile.connection = {
        ...profile.connection!,
        provider: "openai",
        modelSettings: [
          {
            modelId: profile.models[0]!,
            reasoning: { allowed: ["medium", "high"], default: "medium" },
            fast: { allowed: ["balanced", "fast"], default: "balanced" },
            tools: { allowed: ["function"], default: "function" },
          },
        ],
      };
      const account = fixture.value.accounts[0]!;
      account.profileId = profile.id;
      account.modelCatalog = {
        status: "snapshot",
        source: "codex",
        fetchedAt: "2026-10-26T12:00:00Z",
        models: profile.models,
      };
      fixture.value.nextCursor = null;
      const refreshed = {
        ...profile,
        connection: {
          ...profile.connection,
          modelSettings: [
            {
              ...profile.connection.modelSettings[0]!,
              reasoning:
                scenario === "reasoning removed"
                  ? null
                  : { allowed: ["medium"], default: "medium" },
              fast: null,
            },
          ],
        },
      };
      const api = {
        list: vi
          .fn<GatewayModelAccountsApi["list"]>()
          .mockResolvedValue(fixture),
        get: vi
          .fn<GatewayModelAccountsApi["get"]>()
          .mockImplementation(async (_id, options) => ({
            status: "ok",
            value: {
              account,
              profile: options?.forceRefresh ? refreshed : profile,
            },
          })),
      };
      view = { ...view, sources: apiSources() };
      renderDialog(repositoryTarget, { gatewayAccounts: fixture }, undefined, {
        api,
      });
      await choose("Add a new provider");
      await chooseSelect("Provider", "Codex");
      await chooseSelect("Account", /^Selected account/);
      await chooseSelect("Review depth", /^Medium/);
      await chooseSelect("Review depth", /^High/);
      fireEvent.click(screen.getByRole("checkbox", { name: /^Fast mode/ }));
      fireEvent.click(screen.getByRole("button", { name: "Refresh models" }));
      await screen.findByText(
        /ReviewRouter does not offer .*settings? for this model/,
      );
      const save = screen.getByRole("button", {
        name: "Use for this repository",
      });
      expect(save).toHaveProperty("disabled", true);
      expect(
        screen.getByRole("combobox", { name: /^Review depth/ }).textContent,
      ).toContain(
        scenario === "reasoning removed"
          ? "selected, unavailable in ReviewRouter"
          : "selected, unsupported",
      );
      expect(
        screen.getByRole("checkbox", { name: /^Fast mode/ }),
      ).toHaveProperty("checked", true);
      expect(saveProviderRosterAction).not.toHaveBeenCalled();
      await chooseSelect(
        "Review depth",
        scenario === "reasoning removed" ? "Account default" : /^Medium/,
      );
      fireEvent.click(screen.getByRole("checkbox", { name: /^Fast mode/ }));
      expect(save).toHaveProperty("disabled", false);
      expect(saveProviderRosterAction).not.toHaveBeenCalled();
    },
  );

  it("requires an explicit correction of saved unsupported MiMo settings before unrelated edits can save", async () => {
    const legacy = {
      profileId: "mimo-existing",
      reasoningEffort: "xhigh" as const,
      fastMode: true,
      agenticContext: true,
      requiredHealthy: true,
    };
    view = {
      ...view,
      defaultSelection: null,
      profiles: [
        {
          id: "mimo-existing",
          label: "Saved MiMo",
          model: "mimo-v2.6-pro",
          authMode: "mimo_token_plan_api_key",
          credentialKind: "user_ci_secret",
          gatewayBindingId: null,
          isDefault: false,
          decision: { allowed: true },
          refusedRepositoryCount: 0,
        },
      ],
      repositories: [
        { ...view.repositories[0]!, source: "repository", selection: legacy },
      ],
    };
    renderDialog(repositoryTarget);
    await screen.findByText("Saved MiMo");
    fireEvent.click(
      screen.getByRole("checkbox", { name: /^Read related files/ }),
    );
    const save = screen.getByRole("button", {
      name: "Use for this repository",
    });
    expect(save).toHaveProperty("disabled", true);
    fireEvent.click(save);
    expect(saveProviderRosterAction).not.toHaveBeenCalled();
    expect(
      screen.getByText(/The saved review depth or fast mode is not supported/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("combobox", { name: /^Review depth/ }));
    const high = await screen.findByRole("option", { name: /^High/ });
    fireEvent.mouseMove(high);
    fireEvent.click(high);
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: /^Review depth/ }).textContent,
      ).toContain("High"),
    );
    fireEvent.click(screen.getByRole("checkbox", { name: /^Fast mode/ }));
    await waitFor(() => expect(save).toHaveProperty("disabled", false));
    vi.mocked(saveProviderRosterAction).mockResolvedValueOnce({
      status: "saved",
      results: [
        { repositoryId: "repo_1", fullName: "acme/widget", status: "applied" },
      ],
    });
    fireEvent.click(save);
    await waitFor(() =>
      expect(saveProviderRosterAction).toHaveBeenCalledWith(
        expect.objectContaining(
          singletonRosterExpectation({
            provider: { kind: "profile", profileId: "mimo-existing" },
            settings: {
              reasoningEffort: "high",
              fastMode: false,
              agenticContext: false,
            },
          }),
        ),
      ),
    );
    expect(legacy).toMatchObject({
      reasoningEffort: "xhigh",
      fastMode: true,
      agenticContext: true,
    });
  });
  it.each(apiKeyProviders)(
    "offers exactly two storage choices for $label and links to Connections without personal connections",
    async (provider) => {
      view = {
        ...view,
        gatewaySetupProviders: apiKeyProviders.map((row) => row.id),
        sources: [
          {
            key: "gateway_binding",
            credentialKind: "gateway_binding",
            authMode: "codex_account_gateway",
            decision: { allowed: true },
          },
          ...apiKeyProviders.map((row) => ({
            key: `user_ci_secret:${row.directAuthMode}` as const,
            credentialKind: "user_ci_secret" as const,
            authMode: row.directAuthMode,
            decision: { allowed: true as const },
          })),
          {
            key: "managed_api_key:openrouter_api_key",
            credentialKind: "managed_api_key",
            authMode: "openrouter_api_key",
            decision: { allowed: true },
          },
        ],
      };
      renderDialog(repositoryTarget, {
        initialIntent: {
          provider: provider.id,
          storage: "github_secrets",
          workspaceId: "workspace_1",
          repositoryIds: ["repo_1"],
        },
      });
      const github = await screen.findByRole("radio", {
        name: "GitHub Secrets",
      });
      expect(github.getAttribute("aria-checked")).toBe("true");
      expect(
        screen
          .getByRole("radio", { name: provider.label })
          .getAttribute("aria-checked"),
      ).toBe("true");
      expect(screen.queryByLabelText("API key")).toBeNull();
      fireEvent.click(screen.getByRole("radio", { name: "ReviewRouter" }));
      const link = screen.getByRole("link", {
        name: "Connect account",
      });
      const url = new URL(link.getAttribute("href")!, "https://example.test");
      expect(url.pathname).toBe("/dashboard/setup");
      expect(url.searchParams.get("workspace")).toBe("workspace_1");
      expect(url.searchParams.has("keyProvider")).toBe(false);
      expect(
        screen.getAllByRole("radio", {
          name: /^(GitHub Secrets|ReviewRouter)$/,
        }),
      ).toHaveLength(2);
      expect(saveProviderRosterAction).not.toHaveBeenCalled();
    },
  );
  it("shows the inherited workspace default as already chosen for a repository", async () => {
    renderDialog(repositoryTarget);
    const inherited = (
      await screen.findByText("Workspace default: Team Claude")
    ).closest("label")!;
    expect(
      inherited.querySelector('[role="radio"]')!.getAttribute("aria-checked"),
    ).toBe("true");
    expect(inherited.textContent).toContain("In use");
    // Nothing changed yet, so there is nothing to save.
    expect(
      (
        screen.getByRole("button", {
          name: "Use the workspace default",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("keeps the displayed workspace and repository versions when the source wizard is open across a refresh", async () => {
    view = {
      ...view,
      workspaceVersion: 7,
      repositories: view.repositories.map((row) => ({ ...row, version: 3 })),
    };
    const client = renderDialog(repositoryTarget);
    await choose("Second Claude");
    await act(async () =>
      client.setQueryData(
        providerSetupQueryKeys.view("workspace_1", ["repo_1"]),
        {
          ...view,
          workspaceVersion: 8,
          repositories: view.repositories.map((row) => ({
            ...row,
            version: 4,
          })),
        },
      ),
    );
    vi.mocked(saveProviderRosterAction).mockResolvedValueOnce({
      status: "error",
      error: "dashboard_action_stale",
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Use for this repository" }),
    );
    await screen.findByRole("alert");
    expect(saveProviderRosterAction).toHaveBeenCalledTimes(1);
    expect(vi.mocked(saveProviderRosterAction).mock.calls[0]![0]).toMatchObject(
      {
        expectedWorkspaceVersion: 7,
        target: {
          kind: "repositories",
          repositories: [{ repositoryId: "repo_1", expectedVersion: 3 }],
        },
        reviewers: [
          { provider: { kind: "profile", profileId: "profile_other" } },
        ],
      },
    );
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("attaches an existing provider by its ID, never by its credential and model", async () => {
    renderDialog(repositoryTarget);
    // Wait for opening autofocus before interacting with the modal.
    await waitFor(() =>
      expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(
        true,
      ),
    );
    await choose("Second Claude");
    fireEvent.click(
      screen.getByRole("button", { name: "Use for this repository" }),
    );
    await waitFor(() =>
      expect(saveProviderRosterAction).toHaveBeenCalledOnce(),
    );
    expect(vi.mocked(saveProviderRosterAction).mock.calls[0]![0]).toMatchObject(
      expect.objectContaining(
        singletonRosterExpectation({
          workspaceId: "workspace_1",
          target: { kind: "repositories", repositoryIds: ["repo_1"] },
          provider: { kind: "profile", profileId: "profile_other" },
        }),
      ),
    );
    // Claude Code needs its secret next: the dialog moves to that step and
    // takes the focus there.
    const secretStep = await screen.findByRole("button", {
      name: "2. Add secret",
    });
    await waitFor(() =>
      expect(secretStep.getAttribute("aria-current")).toBe("step"),
    );
    await waitFor(() => expect(document.activeElement).toBe(secretStep));
    // The credential dialog must remain mounted; refreshing its server
    // parent here would discard the unsaved in-dialog setup step.
    expect(routerMocks.refresh).not.toHaveBeenCalled();
    const returnLink = screen.getByRole("link", {
      name: "Back to repository setup",
    });
    const url = new URL(
      returnLink.getAttribute("href")!,
      "https://example.test",
    );
    expect(url.searchParams.get("workspace")).toBe("workspace_1");
    expect(url.searchParams.get("repository")).toBe("acme/widget");
    expect(url.searchParams.get("section")).toBe("repositories");
  });

  it("preserves the dialog and focus when the compact row hides", async () => {
    view = {
      ...view,
      sources: apiSources(),
      repositories: [
        {
          ...view.repositories[0]!,
          source: "repository",
          selection: selection("profile_other"),
        },
      ],
    };
    const client = new QueryClient();
    const dialogProps = {
      workspaceId: "workspace_1",
      target: repositoryTarget,
      mutationsEnabled: true,
      modelOptions: [],
      gatewayAccounts: {
        status: "ok" as const,
        value: { accounts: [], profiles: [], nextCursor: null },
      },
      agentProfileOptions: [],
    };
    const ownSummary: ProviderLineSummary = {
      source: "repository",
      profile: {
        label: "Second Claude",
        model: "opus",
        authMode: "claude_code_oauth",
        credentialKind: "user_ci_secret",
      },
    };
    const inheritedSummary: ProviderLineSummary = {
      source: "workspace",
      profile: {
        label: "Team Claude",
        model: "opus",
        authMode: "claude_code_oauth",
        credentialKind: "user_ci_secret",
      },
    };
    const renderLine = (summary: ProviderLineSummary) => (
      <QueryClientProvider client={client}>
        <input
          id="repo-setup-repo_1"
          type="checkbox"
          aria-label="Repository setup"
        />
        <ProviderLine
          {...dialogProps}
          compact
          compactReturnFocusId="repo-setup-repo_1"
          summary={summary}
        />
      </QueryClientProvider>
    );
    const rendered = render(renderLine(ownSummary));

    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.click(
      await screen.findByRole("radio", {
        name: /Workspace default: Team Claude/,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Use the workspace default" }),
    );

    const credentialStep = await screen.findByRole("button", {
      name: "2. Add secret",
    });
    await waitFor(() =>
      expect(credentialStep.getAttribute("aria-current")).toBe("step"),
    );

    // The server action revalidates the dashboard and the compact row now
    // follows the workspace default. Its still-open credential dialog must
    // remain mounted until the user finishes or closes that step.
    rendered.rerender(renderLine(inheritedSummary));
    expect(screen.getByRole("dialog")).toBeTruthy();
    const stepAfterRefresh = screen.getByRole("button", {
      name: "2. Add secret",
    });
    expect(stepAfterRefresh.getAttribute("aria-current")).toBe("step");
    expect(screen.getByText("Provider for acme/widget")).toBeTruthy();

    const close = screen.getByRole("button", { name: "Close provider setup" });
    close.focus();
    fireEvent.click(close);
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByText("Default: Team Claude")).toBeNull();
      const returnFocus = screen.getByRole("checkbox", {
        name: "Repository setup",
      });
      expect(document.activeElement).toBe(returnFocus);
    });
  });

  it("keeps focus on the credential step when opening autofocus is still queued", async () => {
    const frames = new Map<number, FrameRequestCallback>();
    let frameId = 0;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      const id = ++frameId;
      frames.set(id, callback);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
    const flushFrame = async () => {
      await act(async () => {
        const pending = [...frames.values()];
        frames.clear();
        for (const callback of pending) callback(performance.now());
      });
    };

    renderDialog(repositoryTarget);
    const trigger = screen.getByText("Change provider");
    await choose("Second Claude");
    // The opening dialog's autofocus has not run yet. A fast save can move to
    // credentials before that pending frame focuses the first dialog control.
    expect(frames.size).toBeGreaterThan(0);
    fireEvent.click(
      screen.getByRole("button", { name: "Use for this repository" }),
    );
    const secretStep = await screen.findByRole("button", {
      name: "2. Add secret",
    });
    await waitFor(() =>
      expect(secretStep.getAttribute("aria-current")).toBe("step"),
    );
    await flushFrame();
    expect(document.activeElement).toBe(secretStep);
    await act(async () => {
      fireEvent.keyDown(secretStep, { key: "Escape" });
    });
    await flushFrame();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("keeps focus on the workspace save result when opening autofocus is still queued", async () => {
    const frames = new Map<number, FrameRequestCallback>();
    let frameId = 0;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      const id = ++frameId;
      frames.set(id, callback);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));

    view = { ...view, target: "workspace", repositories: [] };
    renderDialog({ kind: "workspace" });
    await choose("Second Claude");
    // A fast save can finish before the opening dialog focuses its first control.
    expect(frames.size).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Set as default" }));
    const heading = await screen.findByRole("heading", {
      name: "Workspace default saved",
    });
    expect(routerMocks.refresh).toHaveBeenCalledOnce();

    await act(async () => {
      const pending = [...frames.values()];
      frames.clear();
      for (const callback of pending) callback(performance.now());
    });

    expect(document.activeElement).toBe(heading);
  });

  it("keeps repository step navigation locked until a provider save finishes", async () => {
    let finishSave!: (
      result: Awaited<ReturnType<typeof saveProviderRosterAction>>,
    ) => void;
    vi.mocked(saveProviderRosterAction).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSave = resolve;
        }),
    );
    renderDialog(repositoryTarget);
    await choose("Second Claude");
    fireEvent.click(
      screen.getByRole("button", { name: "Use for this repository" }),
    );
    await waitFor(() =>
      expect(saveProviderRosterAction).toHaveBeenCalledOnce(),
    );

    const providerStep = screen.getByRole("button", { name: "1. Provider" });
    const secretStep = screen.getByRole("button", { name: "2. Add secret" });
    // Leaving and reentering the choice step must not create a fresh form
    // that can submit a second mutation while the first save is unresolved.
    fireEvent.click(secretStep);
    fireEvent.click(providerStep);
    await choose("Second Claude");
    fireEvent.click(
      screen.getByRole("button", {
        name: /^(Saving\.\.\.|Use for this repository)$/,
      }),
    );

    expect(saveProviderRosterAction).toHaveBeenCalledOnce();
    expect(providerStep).toHaveProperty("disabled", true);
    expect(secretStep).toHaveProperty("disabled", true);
    expect(providerStep.getAttribute("aria-current")).toBe("step");

    await act(async () => {
      finishSave({
        status: "saved",
        results: [
          {
            repositoryId: "repo_1",
            fullName: "acme/widget",
            status: "applied",
          },
        ],
      });
    });

    await waitFor(() => {
      expect(providerStep).toHaveProperty("disabled", false);
      expect(secretStep).toHaveProperty("disabled", false);
      expect(secretStep.getAttribute("aria-current")).toBe("step");
    });
    fireEvent.click(providerStep);
    expect(providerStep.getAttribute("aria-current")).toBe("step");
    expect(screen.getByText("Second Claude")).toBeTruthy();
    expect(saveProviderRosterAction).toHaveBeenCalledOnce();
  });

  it("returns a repository with its own provider to the workspace default", async () => {
    view = {
      ...view,
      repositories: [
        {
          ...view.repositories[0]!,
          source: "repository",
          selection: selection("profile_other"),
        },
      ],
    };
    renderDialog(repositoryTarget);
    await choose("Workspace default: Team Claude");
    fireEvent.click(
      screen.getByRole("button", { name: "Use the workspace default" }),
    );
    await waitFor(() =>
      expect(saveProviderRosterAction).toHaveBeenCalledWith({
        workspaceId: "workspace_1",
        expectedWorkspaceVersion: null,
        target: {
          kind: "repositories",
          repositories: [{ repositoryId: "repo_1", expectedVersion: null }],
        },
        reviewers: null,
      }),
    );
    expect(inheritWorkspaceDefaultProviderAction).not.toHaveBeenCalled();
  });

  it("does not inherit a workspace default that disappeared after it was chosen", async () => {
    view = {
      ...view,
      repositories: [
        {
          ...view.repositories[0]!,
          source: "repository",
          selection: selection("profile_other"),
        },
      ],
    };
    const client = renderDialog(repositoryTarget);
    await choose("Workspace default: Team Claude");
    expect(
      screen.getByRole("button", { name: "Use the workspace default" }),
    ).toHaveProperty("disabled", false);

    // Another administrator removed the default, but this repository still
    // has its own provider. A stale choice must not clear that selection.
    view = {
      ...view,
      defaultSelection: null,
      profiles: view.profiles.map((profile) => ({
        ...profile,
        isDefault: false,
      })),
    };
    await act(async () => {
      await client.refetchQueries({
        queryKey: providerSetupQueryKeys.view("workspace_1", ["repo_1"]),
        exact: true,
      });
    });
    await waitFor(() =>
      expect(screen.queryByText("Workspace default: Team Claude")).toBeNull(),
    );

    const inherit = screen.getByRole("button", {
      name: "Use the workspace default",
    });
    expect(inherit).toHaveProperty("disabled", true);
    fireEvent.click(inherit);
    expect(inheritWorkspaceDefaultProviderAction).not.toHaveBeenCalled();
    expect(saveProviderRosterAction).not.toHaveBeenCalled();

    // Choosing an available provider is still possible after the refresh.
    await choose("Team Claude");
    expect(
      screen.getByRole("button", { name: "Use for this repository" }),
    ).toHaveProperty("disabled", false);
  });

  it.each(["default", "profile"] as const)(
    "allows choosing a new provider when the last %s choice disappears",
    async (choiceKind) => {
      view = { ...view, sources: apiSources() };
      const client = renderDialog(repositoryTarget);
      await choose(
        choiceKind === "default"
          ? "Workspace default: Team Claude"
          : "Second Claude",
      );

      view = {
        ...view,
        defaultSelection: null,
        profiles: [],
        repositories: view.repositories.map((repository) => ({
          ...repository,
          source: "none" as const,
          selection: null,
        })),
      };
      await act(async () => {
        await client.refetchQueries({
          queryKey: providerSetupQueryKeys.view("workspace_1", ["repo_1"]),
          exact: true,
        });
      });
      await screen.findByRole("heading", { name: "Add the first provider" });

      const add = (await screen.findByText("Add a new provider"))
        .closest("label")!
        .querySelector('[role="radio"]')!;
      // Recover explicitly; a refresh must not silently replace the choice.
      expect(add.getAttribute("aria-checked")).toBe("false");
      expect(screen.queryByRole("radio", { name: "OpenRouter" })).toBeNull();
      expect(saveProviderRosterAction).not.toHaveBeenCalled();
      expect(inheritWorkspaceDefaultProviderAction).not.toHaveBeenCalled();

      fireEvent.click(add);
      await chooseSelect("Provider", "OpenRouter");
      fireEvent.click(screen.getByRole("radio", { name: "GitHub Secrets" }));
      const save = screen.getByRole("button", {
        name: "Use for this repository",
      });
      expect(save).toHaveProperty("disabled", false);
      fireEvent.click(save);
      await waitFor(() =>
        expect(saveProviderRosterAction).toHaveBeenCalledOnce(),
      );
      expect(
        vi.mocked(saveProviderRosterAction).mock.calls[0]![0],
      ).toMatchObject(
        expect.objectContaining(
          singletonRosterExpectation({
            target: { kind: "repositories", repositoryIds: ["repo_1"] },
            provider: {
              kind: "new",
              credential: {
                kind: "user_ci_secret",
                authMode: "openrouter_api_key",
              },
            },
          }),
        ),
      );
      expect(inheritWorkspaceDefaultProviderAction).not.toHaveBeenCalled();
    },
  );

  it("preserves an unsaved provider choice through a failed refresh and blocks saving until retry succeeds", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    renderDialog(repositoryTarget, {}, undefined, undefined, client);
    await choose("Second Claude");
    const expectSecondClaudeChosen = () => {
      const option = screen.getByText("Second Claude").closest("label")!;
      expect(
        option.querySelector('[role="radio"]')!.getAttribute("aria-checked"),
      ).toBe("true");
    };
    expectSecondClaudeChosen();
    expect(
      screen.getByRole("button", { name: "Use for this repository" }),
    ).toHaveProperty("disabled", false);
    vi.mocked(fetch).mockRejectedValueOnce(
      new Error("provider_setup_unavailable"),
    );
    const queryKey = providerSetupQueryKeys.view("workspace_1", ["repo_1"]);

    await act(async () => {
      await client.refetchQueries({ queryKey, exact: true });
    });

    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(client.getQueryState(queryKey)?.status).toBe("error");
    expect(client.getQueryData(queryKey)).toBeDefined();
    const save = screen.getByRole("button", {
      name: "Use for this repository",
    });
    expect(save).toHaveProperty("disabled", true);
    fireEvent.click(save);
    expect(saveProviderRosterAction).not.toHaveBeenCalled();
    expectSecondClaudeChosen();
    expect(
      screen.queryByText("Changes are turned off for this dashboard."),
    ).toBeNull();

    fireEvent.click(retry);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Use for this repository" }),
      ).toHaveProperty("disabled", false),
    );
    expectSecondClaudeChosen();
    fireEvent.click(
      screen.getByRole("button", { name: "Use for this repository" }),
    );
    await waitFor(() =>
      expect(saveProviderRosterAction).toHaveBeenCalledOnce(),
    );
    expect(vi.mocked(saveProviderRosterAction).mock.calls[0]![0]).toMatchObject(
      expect.objectContaining(
        singletonRosterExpectation({
          provider: { kind: "profile", profileId: "profile_other" },
        }),
      ),
    );
    expect(inheritWorkspaceDefaultProviderAction).not.toHaveBeenCalled();
  });

  it("lets a repository request inheritance without editing legacy MiMo default settings", async () => {
    const legacy = {
      ...selection("profile_default"),
      reasoningEffort: "xhigh" as const,
      fastMode: true,
    };
    view = {
      ...view,
      defaultSelection: legacy,
      profiles: [
        {
          ...claudeProfile("profile_default", "Team MiMo", true),
          authMode: "mimo_token_plan_api_key",
          model: "mimo-v2.6-pro",
        },
        claudeProfile("profile_other", "Second Claude"),
      ],
      repositories: [
        {
          ...view.repositories[0]!,
          source: "repository",
          selection: selection("profile_other"),
        },
      ],
    };
    renderDialog(repositoryTarget);
    await choose("Workspace default: Team MiMo");
    const inherit = screen.getByRole("button", {
      name: "Use the workspace default",
    });
    expect(inherit).toHaveProperty("disabled", false);
    fireEvent.click(inherit);
    await waitFor(() =>
      expect(saveProviderRosterAction).toHaveBeenCalledWith({
        workspaceId: "workspace_1",
        expectedWorkspaceVersion: null,
        target: {
          kind: "repositories",
          repositories: [{ repositoryId: "repo_1", expectedVersion: null }],
        },
        reviewers: null,
      }),
    );
    expect(inheritWorkspaceDefaultProviderAction).not.toHaveBeenCalled();
    expect(view.defaultSelection).toEqual(legacy);
  });

  it("sets the workspace default and reports each repository of a bulk change", async () => {
    view = { ...view, target: "workspace", repositories: [] };
    renderDialog({ kind: "workspace" });
    await choose("Second Claude");
    fireEvent.click(screen.getByRole("button", { name: "Set as default" }));
    await waitFor(() =>
      expect(saveProviderRosterAction).toHaveBeenCalledWith(
        expect.objectContaining(
          singletonRosterExpectation({
            target: { kind: "workspace" },
            provider: { kind: "profile", profileId: "profile_other" },
          }),
        ),
      ),
    );
    const heading = await screen.findByRole("heading", {
      name: "Workspace default saved",
    });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(
      screen.getByRole("link", { name: "Finish repository setup" }),
    ).toBeTruthy();
    cleanup();

    view = {
      ...view,
      target: "repositories",
      repositories: ["repo_1", "repo_2"].map((id) => ({
        id,
        fullName: `acme/${id}`,
        source: "workspace" as const,
        selection: null,
        useDefault: { allowed: true as const },
      })),
    };
    vi.mocked(saveProviderRosterAction).mockResolvedValueOnce({
      status: "saved",
      results: [
        { repositoryId: "repo_1", fullName: "acme/repo_1", status: "applied" },
        {
          repositoryId: "repo_2",
          fullName: "",
          status: "denied",
          reason: "repository_direct_config_required",
        },
      ],
    });
    renderDialog({
      kind: "repositories",
      repositories: [
        { id: "repo_1", fullName: "acme/repo_1" },
        { id: "repo_2", fullName: "acme/repo_2" },
      ],
    });
    await choose("Second Claude");
    fireEvent.click(
      screen.getByRole("button", { name: "Use for 2 repositories" }),
    );
    expect(
      await screen.findByText(/The provider is set for 1 of 2 repositories/),
    ).toBeTruthy();
    expect(screen.getByText("Not allowed")).toBeTruthy();
    expect(screen.getByText("Repository", { exact: true })).toBeTruthy();
    expect(screen.queryByText("repo_2", { exact: true })).toBeNull();
    expect(
      screen.getByText(
        "You need Maintainer or administrator access to this repository.",
      ),
    ).toBeTruthy();
    view = {
      ...view,
      repositories: view.repositories.filter((row) => row.id === "repo_2"),
    };
    fireEvent.click(
      screen.getByRole("button", {
        name: "Retry unsuccessful repositories (1)",
      }),
    );
    await choose("Second Claude");
    vi.mocked(saveProviderRosterAction).mockResolvedValueOnce({
      status: "saved",
      results: [
        { repositoryId: "repo_2", fullName: "acme/repo_2", status: "applied" },
      ],
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Use for 1 repository" }),
    );
    await waitFor(() =>
      expect(saveProviderRosterAction).toHaveBeenLastCalledWith(
        expect.objectContaining({
          target: {
            kind: "repositories",
            repositories: [{ repositoryId: "repo_2", expectedVersion: null }],
          },
        }),
      ),
    );
    expect(
      await screen.findByText(/The provider is set for all 2 repositories/),
    ).toBeTruthy();
  });

  it("keeps the bulk target and its results until the dialog closes, then clears the selection", async () => {
    view = {
      ...view,
      repositories: ["repo_1", "repo_2"].map((id) => ({
        id,
        fullName: `acme/${id}`,
        source: "workspace" as const,
        selection: null,
        useDefault: { allowed: true as const },
      })),
    };
    vi.mocked(saveProviderRosterAction).mockResolvedValueOnce({
      status: "saved",
      results: ["repo_1", "repo_2"].map((id) => ({
        repositoryId: id,
        fullName: `acme/${id}`,
        status: "applied" as const,
      })),
    });
    const repositories = ["repo_1", "repo_2"].map((id) => ({
      id,
      fullName: `acme/${id}`,
    }));
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RepositorySelectionProvider
          workspaceId="workspace_1"
          inventory={repositories.map((repository) => ({
            repositoryId: repository.id,
            fullName: repository.fullName,
            available: true,
          }))}
        >
          <BulkProviderSetupAction
            workspaceId="workspace_1"
            mutationsEnabled
            modelOptions={[]}
            gatewayAccounts={undefined}
            agentProfileOptions={[]}
            limit={100}
            editableRepositoryIds={repositories.map(
              (repository) => repository.id,
            )}
          />
          {repositories.map((repository) => (
            <RepositorySelectionCheckbox
              key={repository.id}
              repositoryId={repository.id}
            />
          ))}
        </RepositorySelectionProvider>
      </QueryClientProvider>,
    );
    for (const repository of repositories)
      fireEvent.click(
        screen.getByRole("checkbox", { name: `Select ${repository.fullName}` }),
      );
    fireEvent.click(
      screen.getByRole("button", { name: "Configure providers" }),
    );
    await choose("Second Claude");
    fireEvent.click(
      screen.getByRole("button", { name: "Use for 2 repositories" }),
    );
    expect(
      await screen.findByText(/The provider is set for all 2 repositories/),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Provider for 2 repositories" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    // Closing after a save clears the shared table selection.
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Configure providers" }),
      ).toHaveProperty("disabled", true),
    );
    for (const repository of repositories)
      expect(
        screen.getByRole("checkbox", { name: `Select ${repository.fullName}` }),
      ).toHaveProperty("checked", false);
    // Every read named the opened repositories, never an emptied selection.
    for (const [url] of vi.mocked(fetch).mock.calls)
      expect(String(url)).toContain("repository=repo_1&repository=repo_2");
  });
});

describe("Configure providers on the shared table selection", () => {
  const renderBulk = (
    count: number,
    { limit, editable }: { limit: number; editable: readonly string[] },
  ) => {
    const repositories = Array.from({ length: count }, (_, index) => ({
      id: `repo_${index + 1}`,
      fullName: `acme/repo_${index + 1}`,
    }));
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RepositorySelectionProvider
          workspaceId="workspace_1"
          inventory={repositories.map((repository) => ({
            repositoryId: repository.id,
            fullName: repository.fullName,
            available: true,
          }))}
        >
          <BulkProviderSetupAction
            workspaceId="workspace_1"
            mutationsEnabled
            modelOptions={[]}
            gatewayAccounts={undefined}
            agentProfileOptions={[]}
            limit={limit}
            editableRepositoryIds={editable}
          />
          {repositories.map((repository) => (
            <RepositorySelectionCheckbox
              key={repository.id}
              repositoryId={repository.id}
            />
          ))}
        </RepositorySelectionProvider>
      </QueryClientProvider>,
    );
    for (const repository of repositories)
      fireEvent.click(
        screen.getByRole("checkbox", { name: `Select ${repository.fullName}` }),
      );
    return screen.getByRole("button", { name: "Configure providers" });
  };

  it("refuses more repositories than one change may target and says why", () => {
    const trigger = renderBulk(3, {
      limit: 2,
      editable: ["repo_1", "repo_2", "repo_3"],
    });
    expect(trigger).toHaveProperty("disabled", true);
    expect(trigger.getAttribute("title")).toBe(
      "Up to 2 repositories per change.",
    );
    expect(
      document.getElementById(trigger.getAttribute("aria-describedby")!)
        ?.textContent,
    ).toBe("Up to 2 repositories per change.");
  });

  it("refuses a selection with repositories the viewer cannot change", () => {
    const trigger = renderBulk(2, { limit: 100, editable: ["repo_1"] });
    expect(trigger).toHaveProperty("disabled", true);
    expect(
      document.getElementById(trigger.getAttribute("aria-describedby")!)
        ?.textContent,
    ).toBe("1 repository of the selection cannot be changed now.");
  });

  it("opens for an editable selection within the limit", () => {
    const trigger = renderBulk(2, {
      limit: 2,
      editable: ["repo_1", "repo_2"],
    });
    expect(trigger).toHaveProperty("disabled", false);
    expect(trigger.hasAttribute("aria-describedby")).toBe(false);
  });
});

it("labels inherited GitLab reviewers without claiming GitHub secrets can be used", () => {
  const gateway = {
    label: "Team",
    model: "model-a",
    authMode: "codex_account_gateway",
    credentialKind: "gateway_binding",
  } as const;
  const direct = {
    label: "Direct",
    model: "model-b",
    authMode: "claude_code_oauth",
    credentialKind: "user_ci_secret",
  } as const;
  expect(
    providerLineCopy(
      { source: "workspace", profile: gateway },
      "repository",
      true,
    ).short,
  ).toContain("Default: Team · model-a");
  const incompatible = providerLineCopy(
    { source: "workspace", profile: gateway, profiles: [gateway, direct] },
    "repository",
    true,
  );
  expect(incompatible.title).toContain("incompatible with GitLab");
  expect(incompatible.detail).toContain("Account Gateway");
  expect(incompatible.attention).toBe(true);
});
