// @vitest-environment jsdom
import { refreshAccountLimits } from "../../adapters/outbound-http/account-limits-refresh-api";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { useContext } from "react";
import { apiKeyProviders } from "@reviewrouter/features-review-providers";
import {
  AccountLimitsLine,
  AccountLimitsReadContext,
} from "../../features/limits/ui";
import {
  afterEach,
  beforeEach,
  expect,
  test,
  vi,
  type MockInstance,
} from "vitest";
import {
  beginGatewayOAuth,
  completeGatewayOAuth,
  bindGatewayAccount,
  detachGatewayAccount,
  listGatewayAccounts,
  readGatewayOperation,
  submitGatewayApiKey,
  mutateGatewayAccount,
} from "../../adapters/actions/account-gateway-account-actions";
import { AccountsAddDialog } from "./accounts-add-dialog";
import { saveSignInRecovery } from "../state/account-signin-recovery";
import {
  accountsCopy,
  removeFromWorkspaceCopy,
} from "../../application/accounts-copy";
import {
  AccountGatewayControls,
  type AccountGatewayManagementApi,
} from "./account-gateway-account-controls";
import type {
  AccountOAuthBeginView,
  AccountOperationView,
  AccountView,
  AccountsPage,
  AccountsResult,
} from "../../application/account-views";

const navigation = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => navigation }));

// Mock only the server boundary. React Query, its caches, and shared dialog/select
// primitives are real; this suite starts no service and sends no OAuth request.
vi.mock("../../adapters/actions/account-gateway-account-actions", () => ({
  beginGatewayNativeConnection: vi.fn(),
  continueGatewayNativeConnection: vi.fn(),
  beginGatewayOAuth: vi.fn(),
  completeGatewayOAuth: vi.fn(),
  pollGatewayOAuth: vi.fn(),
  bindGatewayAccount: vi.fn(),
  detachGatewayAccount: vi.fn(),
  listGatewayAccounts: vi.fn(),
  readGatewayOperation: vi.fn(),
  submitGatewayApiKey: vi.fn(),
  mutateGatewayAccount: vi.fn(),
}));
const oauthProfileId = "openai-codex-oauth-responses-v1";
const context = "workspace-user.signature";
const storageKey = "rr-c3-account-operations:workspace-user";
// Vitest aliases window to Node's global; use its actual DOM storage realm.
const browserLocalStorage = (
  globalThis as typeof globalThis & { jsdom: { window: Window } }
).jsdom.window.localStorage;
const capability =
  "https://auth.openai.com/oauth/authorize?synthetic-owner-capability";
const savedNonce = "9874b2bc-e987-4456-9212-7f94f58932da";
const callbackCode = "synthetic-callback-secret";
const callbackState = "b".repeat(64);
const callbackURL = `http://localhost:1455/auth/callback?code=${callbackCode}&state=${callbackState}`;
const clients = new Set<QueryClient>();
const cacheSnapshots: string[] = [];
let page: AccountsPage;
let storageWrites: MockInstance<Storage["setItem"]>;
let handoff: MockInstance<Window["open"]>;
let anchors: HTMLAnchorElement[];
let reserved: {
  opener: Window | null;
  document: Document;
  location: Pick<Location, "replace">;
  close: ReturnType<typeof vi.fn<() => void>>;
  closed: boolean;
};

test.each(apiKeyProviders)(
  "$label storage switch clears the key and continues in the selected workspace without enrollment",
  async (provider) => {
    const bootstrap = {
      context,
      page: {
        status: "ok" as const,
        value: {
          accounts: [],
          nextCursor: null,
          profiles: [
            {
              id: `profile-${provider.id}`,
              label: provider.label,
              authKind: "api_key" as const,
              provider: provider.directProviderKind,
              protocol: "openai-responses" as const,
              models: [provider.defaultModel],
            },
          ],
        },
      },
    };
    render(
      <AccountGatewayControls
        bootstrap={bootstrap}
        connectOnly
        workspaceId="workspace-selected"
      />,
    );
    const input = await screen.findByLabelText("API key");
    fireEvent.change(input, { target: { value: "synthetic-transient-key" } });
    fireEvent.click(screen.getByRole("radio", { name: "GitHub Secrets" }));
    expect(screen.queryByLabelText("API key")).toBeNull();
    const link = screen.getByRole("link", {
      name: "Continue to provider setup",
    });
    const url = new URL(link.getAttribute("href")!, "https://example.test");
    expect(url.searchParams.get("workspace")).toBe("workspace-selected");
    expect(url.searchParams.get("keyProvider")).toBe(provider.id);
    expect(url.searchParams.getAll("keyRepository")).toEqual([]);
    expect(url.href).not.toContain("synthetic-transient-key");
    fireEvent.click(screen.getByRole("radio", { name: "ReviewRouter" }));
    expect(screen.getByLabelText("API key")).toHaveProperty("value", "");
    expect(submitGatewayApiKey).not.toHaveBeenCalled();
    expect(beginGatewayOAuth).not.toHaveBeenCalled();
  },
);

test("the provider-first connect dialog changes forms without enrollment and clears one-off keys on switch and cancel", async () => {
  await mount();
  const dialog = await openConnectionDialog(/MiMo/);
  expect(screen.queryByRole("menu")).toBeNull();
  expect(screen.queryByRole("menuitem", { name: /Connect with/ })).toBeNull();
  const secret = "synthetic-canceled-provider-key";
  fireEvent.change(within(dialog).getByLabelText("API key"), {
    target: { value: secret },
  });
  fireEvent.click(within(dialog).getByRole("combobox", { name: "Provider" }));
  const codex = await screen.findByRole("option", { name: /^Codex/ });
  fireEvent.mouseMove(codex);
  fireEvent.click(codex);
  expect(within(dialog).queryByLabelText("API key")).toBeNull();
  expect(beginGatewayOAuth).not.toHaveBeenCalled();
  expect(submitGatewayApiKey).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("combobox", { name: "Provider" }));
  const mimo = await screen.findByRole("option", { name: /MiMo/ });
  fireEvent.mouseMove(mimo);
  fireEvent.click(mimo);
  expect(within(dialog).getByLabelText("API key")).toHaveProperty("value", "");
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Close connect account" }),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.body.innerHTML).not.toContain(secret);
  const reopened = await openConnectionDialog(/MiMo/);
  expect(within(reopened).getByLabelText("API key")).toHaveProperty(
    "value",
    "",
  );
  expect(beginGatewayOAuth).not.toHaveBeenCalled();
  expect(submitGatewayApiKey).not.toHaveBeenCalled();
});

function safeOperation(
  nonce: string,
  state: AccountOperationView["state"] = "pending",
): AccountsResult<AccountOperationView> {
  return {
    status: "ok",
    value: {
      nonce,
      state,
      cleanup: "unresolved",
      completion: {
        providerLabel:
          page?.profiles.find((p) => p.authKind === "oauth")?.label ?? "Codex",
        inputKind:
          page?.profiles.find((p) => p.authKind === "oauth")?.connection
            ?.completionInputKind ??
          (page?.profiles.some((p) => p.provider === "claude")
            ? "authorization_code"
            : "callback_url"),
      },
    },
  };
}
function row(state: AccountView["state"] = "staging"): AccountView {
  return {
    connectionId: "codex-connection",
    canManage: true,
    label: "Workspace Codex",
    profileId: oauthProfileId,
    profileLabel: "Codex",
    authKind: "oauth",
    state,
    gatewayRevision: 1,
    mirrorRevision: 1,
    binding: null,
  };
}
function caches(client: QueryClient): string {
  return JSON.stringify({
    queries: client
      .getQueryCache()
      .getAll()
      .map((q) => ({ key: q.queryKey, state: q.state })),
    mutations: client
      .getMutationCache()
      .getAll()
      .map((m) => ({ key: m.options.mutationKey, state: m.state })),
  });
}
function assertNoCapability() {
  const actual = [
    ...cacheSnapshots,
    ...[...clients].map(caches),
    JSON.stringify(storageWrites.mock.calls),
    JSON.stringify({ ...sessionStorage, ...browserLocalStorage }),
    document.body.innerHTML,
    JSON.stringify(vi.mocked(readGatewayOperation).mock.calls),
  ].join("\n");
  expect(actual).not.toContain(capability);
  expect(actual).not.toContain("synthetic-owner-capability");
  expect(actual).not.toContain("authorizationURL");
}
function assertNoCallback() {
  const actual = [
    ...cacheSnapshots,
    ...[...clients].map(caches),
    JSON.stringify(storageWrites.mock.calls),
    JSON.stringify({ ...sessionStorage, ...browserLocalStorage }),
    document.body.innerHTML,
    JSON.stringify(vi.mocked(readGatewayOperation).mock.calls),
  ].join("\n");
  for (const secret of [callbackURL, callbackCode, callbackState])
    expect(actual).not.toContain(secret);
  const field = screen.queryByLabelText(
    /Authorization result address(?: or code)?/,
  ) as HTMLInputElement | null;
  if (field) expect(field.value).toBe("");
}
async function mount(
  props: {
    api?: AccountGatewayManagementApi;
    managementScope?: "workspace" | "personal";
  } = {},
) {
  const view = render(
    <AccountGatewayControls
      bootstrap={{ context, page: { status: "ok", value: page } }}
      {...props}
    />,
  );
  const add = await screen.findByRole("button", {
    name: /Add account|Connect account/,
  });
  await waitFor(() => expect((add as HTMLButtonElement).disabled).toBe(false));

  return view;
}
async function openConnectionDialog(provider?: RegExp) {
  fireEvent.click(
    await screen.findByRole("button", { name: /Add account|Connect account/ }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Connect a provider",
  });
  if (provider) {
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Provider" }));
    const option = await screen.findByRole("option", { name: provider });
    fireEvent.mouseMove(option);
    fireEvent.click(option);
  }
  return dialog;
}
async function chooseBrowser(dialog: HTMLElement) {
  fireEvent.click(
    within(dialog).getByRole("combobox", { name: "Sign-in method" }),
  );
  const option = await screen.findByRole("option", {
    name: /Browser callback/,
  });
  fireEvent.mouseMove(option);
  fireEvent.click(option);
}
async function startEnrollment() {
  const dialog = await openConnectionDialog();
  expect(within(dialog).queryByLabelText("API key")).toBeNull();
  await chooseBrowser(dialog);
  fireEvent.change(within(dialog).getByLabelText("Connection name"), {
    target: { value: "New Codex" },
  });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Sign in to Codex" }),
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("localStorage", browserLocalStorage);
  sessionStorage.clear();
  browserLocalStorage.clear();
  clients.clear();
  cacheSnapshots.length = 0;
  page = {
    profiles: [
      {
        id: "mimo",
        label: "MiMo",
        authKind: "api_key",
        canReconnect: true,
        protocol: "openai-responses",
        models: ["mimo"],
        dedicatedBaseURL: "https://token-plan-sgp.xiaomimimo.com/v1",
      },
      {
        id: oauthProfileId,
        label: "Codex",
        authKind: "oauth",
        canReconnect: false,
        protocol: "openai-responses",
        models: ["codex"],
      },
    ],
    accounts: [row()],
    nextCursor: null,
  };
  // Observe the REAL client created by the public component; preserve its lifecycle.
  const mountClient = QueryClient.prototype.mount;
  vi.spyOn(QueryClient.prototype, "mount").mockImplementation(function (
    this: QueryClient,
  ) {
    clients.add(this);
    this.getQueryCache().subscribe(() => cacheSnapshots.push(caches(this)));
    this.getMutationCache().subscribe(() => cacheSnapshots.push(caches(this)));
    mountClient.call(this);
  });
  storageWrites = vi.spyOn(
    Object.getPrototypeOf(sessionStorage) as Storage,
    "setItem",
  );
  reserved = {
    opener: window,
    document: document.implementation.createHTMLDocument(),
    location: { replace: vi.fn() },
    close: vi.fn(),
    closed: false,
  };
  anchors = [];
  const createElement = reserved.document.createElement.bind(reserved.document);
  vi.spyOn(reserved.document, "createElement").mockImplementation(
    (name, options) => {
      const element = createElement(name, options);
      if (name === "a") {
        const anchor = element as HTMLAnchorElement;
        anchors.push(anchor);
        vi.spyOn(anchor, "click").mockImplementation(() => {
          expect(anchor.target).toBe("_self");
          expect(anchor.rel).toBe("noreferrer");
          expect(anchor.referrerPolicy).toBe("no-referrer");
          reserved.location.replace(anchor.href);
        });
      }
      return element;
    },
  );
  handoff = vi.spyOn(window, "open").mockImplementation(() => {
    assertNoCapability();
    // A narrow WindowProxy double: no real browser or provider navigation.
    return reserved as unknown as Window;
  });
  vi.mocked(listGatewayAccounts).mockImplementation(async () => ({
    status: "ok",
    value: page,
  }));
  vi.mocked(readGatewayOperation).mockImplementation(async (_context, nonce) =>
    safeOperation(nonce),
  );
  vi.mocked(beginGatewayOAuth).mockImplementation(async (_context, intent) => ({
    status: "ok",
    value: {
      operation: {
        nonce: intent.nonce,
        state: "pending",
        cleanup: "unresolved",
      },
      authorizationURL: capability,
    },
  }));
});

function personalApi() {
  return {
    listGatewayAccounts: vi
      .fn<typeof listGatewayAccounts>()
      .mockImplementation(async () => ({ status: "ok", value: page })),
    mutateGatewayAccount: vi
      .fn<typeof mutateGatewayAccount>()
      .mockImplementation(async (_scope, intent) =>
        safeOperation(intent.nonce, "applied"),
      ),
    submitGatewayApiKey: vi
      .fn<typeof submitGatewayApiKey>()
      .mockImplementation(async (_scope, intent) =>
        safeOperation(intent.nonce, "applied"),
      ),
    readGatewayOperation: vi
      .fn<typeof readGatewayOperation>()
      .mockImplementation(async (_scope, nonce) =>
        safeOperation(nonce, "applied"),
      ),
    beginGatewayOAuth: vi
      .fn<typeof beginGatewayOAuth>()
      .mockImplementation(async (_scope, intent) => ({
        status: "ok",
        value: {
          operation: {
            nonce: intent.nonce,
            state: "pending",
            cleanup: "unresolved",
          },
          authorizationURL: capability,
        },
      })),
    completeGatewayOAuth: vi
      .fn<typeof completeGatewayOAuth>()
      .mockImplementation(async (_scope, intent) =>
        safeOperation(intent.nonce, "applied"),
      ),
  };
}

test("the engine's own workspace list keeps one removal for a bound row", async () => {
  page.accounts = [
    {
      ...row("active"),
      binding: {
        id: "workspace-use",
        revision: 2,
        state: "active",
        fencePending: false,
      },
    },
  ];
  await mount();
  expect(
    screen.getAllByRole("button", { name: "Remove from this workspace" }),
  ).toHaveLength(1);
});

test("the engine's own list shows plain statuses, never internal states or fence wording", async () => {
  page.accounts = [
    {
      ...row("quarantined"),
      connectionId: "quarantined",
      label: "Q",
      gatewayRevision: 2,
    },
    {
      ...row("active"),
      connectionId: "fenced-use",
      label: "Waiting use",
      binding: {
        id: "use-1",
        revision: 2,
        state: "active",
        fencePending: true,
      },
    },
    {
      ...row("active"),
      connectionId: "fenced-removal",
      label: "Waiting removal",
      binding: {
        id: "use-2",
        revision: 3,
        state: "revoked",
        fencePending: true,
      },
    },
    { ...row("tombstoned"), connectionId: "retired", label: "Old one" },
  ];
  const view = await mount();
  const rowOf = (label: string) =>
    screen.getByText(label).closest(".py-4") as HTMLElement;
  await screen.findByText("Waiting use");
  expect(rowOf("Waiting use").textContent).toContain("Confirming change");
  expect(rowOf("Waiting use").textContent).toContain(accountsCopy.usedHere);
  expect(rowOf("Waiting removal").textContent).toContain("Confirming change");
  expect(rowOf("Waiting removal").textContent).toContain(
    accountsCopy.notAddedHere,
  );
  expect(rowOf("Q").textContent).toContain("Needs attention");
  expect(rowOf("Old one").textContent).toContain("Retired");
  const titles = [...view.container.querySelectorAll("[title]")]
    .map((element) => element.getAttribute("title"))
    .join(" ");
  for (const internal of [
    /\bquarantined\b/,
    /\btombstoned\b/,
    /fence/i,
    /binding/i,
  ]) {
    expect(view.container.textContent).not.toMatch(internal);
    expect(titles).not.toMatch(internal);
  }
});

test("removal from the engine's own list reports the result in plain words", async () => {
  page.accounts = [
    {
      ...row("active"),
      binding: {
        id: "workspace-use",
        revision: 2,
        state: "active",
        fencePending: false,
      },
    },
  ];
  vi.mocked(detachGatewayAccount).mockResolvedValue({
    status: "ok",
    value: { remoteFenceDelivery: "remote_pending" },
  } as Awaited<ReturnType<typeof detachGatewayAccount>>);
  await mount();
  fireEvent.click(
    screen.getByRole("button", { name: "Remove from this workspace" }),
  );
  expect(await screen.findByText(removeFromWorkspaceCopy.pending)).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/fence/i);
});

test("a failed reread marks kept rows as not refreshed until a reread succeeds", async () => {
  page.accounts = [{ ...row("active"), label: "Kept row" }];
  await mount();
  const rowOf = () =>
    screen.getByText("Kept row").closest(".py-4") as HTMLElement;
  expect(rowOf().textContent).toContain("Ready");
  vi.mocked(listGatewayAccounts).mockResolvedValueOnce({
    status: "unavailable",
  });
  fireEvent.click(screen.getByRole("button", { name: "Refresh connections" }));
  await waitFor(() =>
    expect(rowOf().textContent).toContain("Details could not be refreshed"),
  );
  fireEvent.click(screen.getByRole("button", { name: "Refresh connections" }));
  await waitFor(() => expect(rowOf().textContent).toContain("Ready"));
});

test("a lost response on Add asks to refresh instead of naming bindings", async () => {
  page.accounts = [row("active")];
  vi.mocked(bindGatewayAccount).mockRejectedValue(new Error("lost response"));
  await mount();
  fireEvent.click(
    await screen.findByRole("button", { name: accountsCopy.addHere }),
  );
  expect(
    await screen.findByText(
      "Could not confirm adding it to this workspace. Refresh connections to check.",
    ),
  ).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/binding/i);
});

test("personal scope reuses canonical controls through injected actions and never offers workspace use management", async () => {
  page.accounts = [
    {
      ...row("active"),
      connectionId: "own-source",
      label: "Personal MiMo",
      profileId: "mimo",
      profileLabel: "MiMo",
      authKind: "api_key",
      binding: {
        id: "personal-use",
        revision: 2,
        state: "active",
        fencePending: false,
      },
    },
  ];
  page.canGrantOperatorUse = true;
  const api = personalApi();
  await mount({ api, managementScope: "personal" });
  for (const name of [
    "Select workspace binding",
    "Add to this workspace",
    "Remove from this workspace",
    "Disable",
  ])
    expect(screen.queryByRole("button", { name })).toBeNull();
  expect(screen.queryByLabelText("Workspace ID")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Rename" }));
  let dialog = await screen.findByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText("Connection name"), {
    target: { value: "Shared canonical name" },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
  await waitFor(() =>
    expect(api.mutateGatewayAccount).toHaveBeenCalledWith(context, {
      kind: "rename",
      nonce: expect.any(String),
      connectionId: "own-source",
      gatewayRevision: 1,
      mirrorRevision: 1,
      label: "Shared canonical name",
    }),
  );
  await waitFor(() =>
    expect(
      (
        screen.getByRole("button", {
          name: "Update API key",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Update API key" }));
  dialog = await screen.findByRole("dialog");
  const key = "synthetic-personal-reconnect-key";
  fireEvent.change(within(dialog).getByLabelText("API key"), {
    target: { value: key },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
  await waitFor(() =>
    expect(api.submitGatewayApiKey).toHaveBeenCalledWith(
      context,
      {
        kind: "reconnect",
        nonce: expect.any(String),
        connectionId: "own-source",
        gatewayRevision: 1,
        mirrorRevision: 1,
      },
      key,
    ),
  );
  expect(
    screen.queryByRole("button", { name: "Disable permanently…" }),
  ).toBeNull();
  expect(api.mutateGatewayAccount).not.toHaveBeenCalledWith(
    context,
    expect.objectContaining({ kind: "disable" }),
  );
  expect(mutateGatewayAccount).not.toHaveBeenCalled();
  expect(submitGatewayApiKey).not.toHaveBeenCalled();
  expect(bindGatewayAccount).not.toHaveBeenCalled();
  expect([...clients].map(caches).join("\n")).not.toContain(key);
  expect(JSON.stringify(storageWrites.mock.calls)).not.toContain(key);
});

test("personal OAuth injection preserves the existing one-off handoff and completion custody", async () => {
  const api = personalApi();
  api.readGatewayOperation.mockImplementation(async (_scope, nonce) =>
    safeOperation(nonce),
  );
  await mount({ api, managementScope: "personal" });
  await startEnrollment();
  await waitFor(() => expect(api.beginGatewayOAuth).toHaveBeenCalledTimes(1));
  const nonce = api.beginGatewayOAuth.mock.calls[0]![1].nonce;
  const dialog = await screen.findByRole("dialog", {
    name: "Complete authorization",
  });
  fireEvent.change(
    within(dialog).getByLabelText(/Authorization result address(?: or code)?/),
    { target: { value: callbackURL } },
  );
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Complete authorization" }),
  );
  await waitFor(() =>
    expect(api.completeGatewayOAuth).toHaveBeenCalledWith(context, {
      nonce,
      callbackURL,
    }),
  );
  expect(beginGatewayOAuth).not.toHaveBeenCalled();
  expect(completeGatewayOAuth).not.toHaveBeenCalled();
  expect(api.beginGatewayOAuth).toHaveBeenCalledTimes(1);
  assertNoCapability();
  assertNoCallback();
});
test("personal import continuation associates byte-limit errors and preserves the original operation", async () => {
  sessionStorage.setItem(
    "rr-c3-account-operations:personal:workspace-user",
    JSON.stringify([savedNonce]),
  );
  const resume = {
    kind: "reconnect" as const,
    connectionId: "own-source",
    profileId: oauthProfileId,
    gatewayRevision: 17,
    mirrorRevision: 4,
    credentialImportMethod: "oauth_auth_json" as const,
  };
  const api = personalApi();
  api.readGatewayOperation.mockResolvedValue({
    status: "ok",
    value: {
      nonce: savedNonce,
      state: "pending",
      cleanup: "unresolved",
      resume,
    },
  });
  await mount({ api, managementScope: "personal" });
  fireEvent.click(
    await screen.findByRole("button", { name: "Continue account import" }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Continue account import",
  });
  const field = within(dialog).getByLabelText("Codex auth.json");
  const file = within(dialog).getByLabelText("Or choose an auth.json file");
  const submit = within(dialog).getByRole("button", {
    name: "Continue update",
  });
  fireEvent.input(field, { target: { value: "é".repeat(32769) } });
  fireEvent.click(submit);
  const validation = within(dialog).getByRole("alert");
  expect(validation.textContent).toBe("Enter valid text of 64 KiB or smaller.");
  for (const input of [field, file]) {
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe(validation.id);
  }
  expect(api.submitGatewayApiKey).not.toHaveBeenCalled();
  const secret =
    '{"tokens":{"refresh_token":"synthetic-personal-resume-token"}}';
  fireEvent.input(field, { target: { value: secret } });
  expect(within(dialog).queryByRole("alert")).toBeNull();
  for (const input of [field, file]) {
    expect(input.hasAttribute("aria-invalid")).toBe(false);
    expect(input.hasAttribute("aria-describedby")).toBe(false);
  }
  fireEvent.click(submit);
  await waitFor(() => expect(api.submitGatewayApiKey).toHaveBeenCalledTimes(1));
  expect(api.submitGatewayApiKey).toHaveBeenCalledWith(
    context,
    { ...resume, nonce: savedNonce },
    secret,
  );
  expect(api.beginGatewayOAuth).not.toHaveBeenCalled();
  expect(api.completeGatewayOAuth).not.toHaveBeenCalled();
  expect((field as HTMLTextAreaElement).value).toBe("");
  expect(
    [
      document.body.innerHTML,
      ...cacheSnapshots,
      ...[...clients].map(caches),
      JSON.stringify(storageWrites.mock.calls),
    ].join("\n"),
  ).not.toContain(secret);
});
test.each(["applied", "lost_ack"] as const)(
  "personal key continuation keeps original nonce and discards deferred ready reads (%s)",
  async (outcome) => {
    const personalStorage = "rr-c3-account-operations:personal:workspace-user";
    sessionStorage.setItem(personalStorage, JSON.stringify([savedNonce]));
    const resume = {
      kind: "reconnect" as const,
      connectionId: "own-source",
      profileId: "mimo",
      gatewayRevision: 17,
      mirrorRevision: 4,
    };
    const ready: AccountsResult<AccountOperationView> = {
      status: "ok",
      value: {
        nonce: savedNonce,
        state: "pending",
        cleanup: "unresolved",
        resume,
      },
    };
    const api = personalApi();
    api.readGatewayOperation.mockResolvedValue(ready);
    await mount({ api, managementScope: "personal" });
    await screen.findByRole("button", { name: "Continue key update" });
    expect(
      screen.queryByRole("button", { name: "Resume authorization" }),
    ).toBeNull();
    const client = [...clients][0]!;
    const queryKey = [
      "gateway-accounts",
      "personal:workspace-user",
      "operation",
      savedNonce,
    ] as const;
    let releaseOld!: (value: AccountsResult<AccountOperationView>) => void;
    const oldRead = new Promise<AccountsResult<AccountOperationView>>(
      (resolve) => {
        releaseOld = resolve;
      },
    );
    api.readGatewayOperation.mockImplementationOnce(() => oldRead);
    let oldFetch!: Promise<void>;
    act(() => {
      oldFetch = client.refetchQueries({ queryKey, exact: true });
    });
    await waitFor(() =>
      expect(api.readGatewayOperation).toHaveBeenCalledTimes(2),
    );

    let resolveEntry!: (value: AccountsResult<AccountOperationView>) => void;
    let rejectEntry!: (reason: Error) => void;
    const entry = new Promise<AccountsResult<AccountOperationView>>(
      (resolve, reject) => {
        resolveEntry = resolve;
        rejectEntry = reject;
      },
    );
    api.submitGatewayApiKey.mockImplementation(async () => {
      // The DOM must release the credential before either cancellation or API awaits.
      expect(field.value).toBe("");
      return entry;
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Continue key update" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Continue key update",
    });
    const field = within(dialog).getByLabelText("API key") as HTMLInputElement;
    const secret = "synthetic-original-nonce-continuation-key";
    fireEvent.change(field, { target: { value: secret } });
    const form = field.closest("form")!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(field.value).toBe("");
    await waitFor(() =>
      expect(api.submitGatewayApiKey).toHaveBeenCalledTimes(1),
    );
    expect(api.submitGatewayApiKey).toHaveBeenCalledWith(
      context,
      { ...resume, nonce: savedNonce },
      secret,
    );
    expect(JSON.parse(sessionStorage.getItem(personalStorage)!)).toEqual([
      savedNonce,
    ]);

    let releaseDuring!: (value: AccountsResult<AccountOperationView>) => void;
    const duringRead = new Promise<AccountsResult<AccountOperationView>>(
      (resolve) => {
        releaseDuring = resolve;
      },
    );
    api.readGatewayOperation.mockImplementationOnce(() => duringRead);
    let duringFetch!: Promise<void>;
    act(() => {
      duringFetch = client.refetchQueries({ queryKey, exact: true });
    });
    await waitFor(() =>
      expect(api.readGatewayOperation).toHaveBeenCalledTimes(3),
    );
    await act(async () => {
      if (outcome === "applied")
        resolveEntry(safeOperation(savedNonce, "applied"));
      else rejectEntry(new Error("synthetic_lost_ack"));
    });
    const expectedState = outcome === "applied" ? "applied" : "unknown";
    await waitFor(() =>
      expect(client.getQueryData(queryKey)).toMatchObject({
        status: "ok",
        value: { nonce: savedNonce, state: expectedState },
      }),
    );
    await act(async () => {
      releaseOld(ready);
      releaseDuring(ready);
      await Promise.all([oldFetch, duringFetch]);
    });
    expect(client.getQueryData(queryKey)).toMatchObject({
      status: "ok",
      value: { state: expectedState },
    });
    expect(
      screen.queryByRole("button", { name: "Continue key update" }),
    ).toBeNull();
    // Even a later stale ready response cannot re-enter this nonce in the same owner component.
    await act(async () => {
      await client.refetchQueries({ queryKey, exact: true });
    });
    expect(
      screen.queryByRole("button", { name: "Continue key update" }),
    ).toBeNull();
    expect(api.submitGatewayApiKey).toHaveBeenCalledTimes(1);
    expect(submitGatewayApiKey).not.toHaveBeenCalled();
    const retained = [
      ...cacheSnapshots,
      ...[...clients].map(caches),
      JSON.stringify(storageWrites.mock.calls),
      JSON.stringify({ ...sessionStorage, ...browserLocalStorage }),
      document.body.innerHTML,
    ].join("\n");
    expect(retained).not.toContain(secret);
  },
);

test("late fence permits key reentry only after an explicit fresh ready check on the original nonce", async () => {
  const personalStorage = "rr-c3-account-operations:personal:workspace-user";
  sessionStorage.setItem(personalStorage, JSON.stringify([savedNonce]));
  const resume = {
    kind: "reconnect" as const,
    connectionId: "own-source",
    profileId: "mimo",
    gatewayRevision: 17,
    mirrorRevision: 4,
  };
  const ready: AccountsResult<AccountOperationView> = {
    status: "ok",
    value: {
      nonce: savedNonce,
      state: "pending",
      cleanup: "unresolved",
      resume,
    },
  };
  const api = personalApi();
  let lateFence = false;
  api.readGatewayOperation.mockImplementation(async () =>
    lateFence ? safeOperation(savedNonce) : ready,
  );
  api.submitGatewayApiKey.mockImplementation(async () =>
    lateFence
      ? safeOperation(savedNonce)
      : safeOperation(savedNonce, "applied"),
  );
  await mount({ api, managementScope: "personal" });
  await screen.findByRole("button", { name: "Continue key update" });
  lateFence = true; // Role-loss fence appears after the original ready response.
  async function enter(key: string) {
    fireEvent.click(
      screen.getByRole("button", { name: "Continue key update" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Continue key update",
    });
    fireEvent.change(within(dialog).getByLabelText("API key"), {
      target: { value: key },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Continue update" }),
    );
  }
  await enter("synthetic-before-late-fence-key");
  await waitFor(() => expect(api.submitGatewayApiKey).toHaveBeenCalledTimes(1));
  await waitFor(() =>
    expect(
      (
        screen.getByRole("button", {
          name: "Check status",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Check status" }));
  await waitFor(() =>
    expect(api.readGatewayOperation).toHaveBeenCalledTimes(2),
  );
  expect(
    screen.queryByRole("button", { name: "Continue key update" }),
  ).toBeNull();
  lateFence = false; // Exact fence ACK has now made the original operation ready again.
  await waitFor(() =>
    expect(
      (
        screen.getByRole("button", {
          name: "Check status",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Check status" }));
  await screen.findByRole("button", { name: "Continue key update" });
  await enter("synthetic-after-ack-key");
  await waitFor(() => expect(api.submitGatewayApiKey).toHaveBeenCalledTimes(2));
  expect(api.submitGatewayApiKey.mock.calls.map((call) => call[1])).toEqual([
    { ...resume, nonce: savedNonce },
    { ...resume, nonce: savedNonce },
  ]);
  expect(JSON.parse(sessionStorage.getItem(personalStorage)!)).toEqual([
    savedNonce,
  ]);
  const retained = [
    ...cacheSnapshots,
    ...[...clients].map(caches),
    JSON.stringify(storageWrites.mock.calls),
  ].join("\n");
  expect(retained).not.toContain("synthetic-before-late-fence-key");
  expect(retained).not.toContain("synthetic-after-ack-key");
});

test("key continuation reports an unconfirmed submission instead of silently dropping the entered key", async () => {
  const personalStorage = "rr-c3-account-operations:personal:workspace-user";
  sessionStorage.setItem(personalStorage, JSON.stringify([savedNonce]));
  const resume = {
    kind: "reconnect" as const,
    connectionId: "own-source",
    profileId: "mimo",
    gatewayRevision: 17,
    mirrorRevision: 4,
  };
  const api = personalApi();
  api.readGatewayOperation.mockResolvedValue({
    status: "ok",
    value: {
      nonce: savedNonce,
      state: "pending",
      cleanup: "unresolved",
      resume,
    },
  });
  api.submitGatewayApiKey.mockRejectedValue(new Error("synthetic_lost_ack"));
  await mount({ api, managementScope: "personal" });
  fireEvent.click(screen.getByRole("button", { name: "Continue key update" }));
  const dialog = await screen.findByRole("dialog", {
    name: "Continue key update",
  });
  const secret = "synthetic-unconfirmed-continuation-key";
  fireEvent.change(within(dialog).getByLabelText("API key"), {
    target: { value: secret },
  });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Continue update" }),
  );
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toMatch(/not confirmed as saved/i);
  expect(alert.textContent).not.toContain(secret);
  expect(alert.textContent).not.toContain("synthetic_lost_ack");
  const client = [...clients][0]!;
  await waitFor(() =>
    expect(
      client.getQueryData([
        "gateway-accounts",
        "personal:workspace-user",
        "operation",
        savedNonce,
      ]),
    ).toMatchObject({
      status: "ok",
      value: { nonce: savedNonce, state: "unknown" },
    }),
  );
});
test("key continuation reports the server rejection reason for an unsaved key", async () => {
  const personalStorage = "rr-c3-account-operations:personal:workspace-user";
  sessionStorage.setItem(personalStorage, JSON.stringify([savedNonce]));
  const resume = {
    kind: "reconnect" as const,
    connectionId: "own-source",
    profileId: "mimo",
    gatewayRevision: 17,
    mirrorRevision: 4,
  };
  const api = personalApi();
  api.readGatewayOperation.mockResolvedValue({
    status: "ok",
    value: {
      nonce: savedNonce,
      state: "pending",
      cleanup: "unresolved",
      resume,
    },
  });
  api.submitGatewayApiKey.mockResolvedValue({ status: "conflict" });
  await mount({ api, managementScope: "personal" });
  fireEvent.click(screen.getByRole("button", { name: "Continue key update" }));
  const dialog = await screen.findByRole("dialog", {
    name: "Continue key update",
  });
  const secret = "synthetic-conflict-continuation-key";
  fireEvent.change(within(dialog).getByLabelText("API key"), {
    target: { value: secret },
  });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Continue update" }),
  );
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("The key was not saved.");
  expect(alert.textContent).toContain(
    "The account changed. Refresh connections before trying again.",
  );
  expect(document.body.innerHTML).not.toContain(secret);
});
afterEach(() => {
  cleanup();
  for (const client of clients) client.clear();
  vi.restoreAllMocks();
});

test("MiMo uses its enabled URL and optional default label once, keeping the key out of caches", async () => {
  page.accounts.push({
    ...row("active"),
    connectionId: "mimo-existing",
    label: "MiMo Account 1",
    profileId: "mimo",
    profileLabel: "MiMo",
    authKind: "api_key",
  });
  vi.mocked(submitGatewayApiKey).mockImplementation(async (_context, intent) =>
    safeOperation(intent.nonce),
  );
  await mount();
  const dialog = await openConnectionDialog(/MiMo/);
  const label = within(dialog).getByLabelText(
    "Connection name (optional)",
  ) as HTMLInputElement;
  expect(label.value).toBe("MiMo Account 2");
  expect(label.required).toBe(false);
  fireEvent.change(label, { target: { value: "" } });
  const key = "synthetic-write-only-MiMo-key";
  fireEvent.change(within(dialog).getByLabelText("API key"), {
    target: { value: key },
  });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Connect account" }),
  );
  await waitFor(() => expect(submitGatewayApiKey).toHaveBeenCalledTimes(1));
  const intent = vi.mocked(submitGatewayApiKey).mock.calls[0]![1];
  expect(intent).toEqual({
    kind: "connect",
    nonce: expect.any(String),
    profileId: "mimo",
    label: "MiMo Account 2",
    baseURL: "https://token-plan-sgp.xiaomimimo.com/v1",
  });
  fireEvent.click(await screen.findByRole("button", { name: "Check status" }));
  await waitFor(() =>
    expect(readGatewayOperation).toHaveBeenCalledWith(context, intent.nonce),
  );
  expect(submitGatewayApiKey).toHaveBeenCalledTimes(1);
  expect([...clients].map(caches).join("\n")).not.toContain(key);
  expect(JSON.stringify(storageWrites.mock.calls)).not.toContain(key);
});

test("manual MiMo URL rejects unenabled regions and provider changes preserve an explicit label", async () => {
  page.profiles.push({
    id: "openrouter",
    label: "OpenRouter",
    protocol: "openai-responses",
    authKind: "api_key",
    models: ["fixture"],
  });
  await mount();
  const dialog = await openConnectionDialog(/MiMo/);
  fireEvent.change(
    within(dialog).getByLabelText("Connection name (optional)"),
    {
      target: { value: "My account" },
    },
  );
  fireEvent.click(
    within(dialog).getByRole("combobox", { name: /Dedicated Base URL/ }),
  );
  expect(
    (await screen.findByRole("option", { name: /China/ })).getAttribute(
      "aria-disabled",
    ),
  ).toBe("true");
  const manualOption = screen.getByRole("option", {
    name: "Enter URL manually",
  });
  fireEvent.mouseMove(manualOption);
  fireEvent.click(manualOption);
  fireEvent.change(
    await within(dialog).findByLabelText("Base URL from your Token Plan"),
    { target: { value: "https://token-plan-cn.xiaomimimo.com/v1" } },
  );
  expect(
    (
      within(dialog).getByRole("button", {
        name: "Connect account",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(submitGatewayApiKey).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("combobox", { name: "Provider" }));
  const routerOption = await screen.findByRole("option", {
    name: /OpenRouter/,
  });
  fireEvent.mouseMove(routerOption);
  fireEvent.click(routerOption);
  expect(
    (
      within(dialog).getByLabelText(
        "Connection name (optional)",
      ) as HTMLInputElement
    ).value,
  ).toBe("My account");
  expect(
    within(dialog).queryByLabelText("Base URL from your Token Plan"),
  ).toBeNull();
});

// Reserve and protect a usable tab during submit, before the awaited server
// boundary; only the fresh response can navigate it, never cache or readback.
test("fresh OAuth handoff bypasses caches/storage and pending readback never reopens it", async () => {
  let releaseBegin!: (response: AccountsResult<AccountOAuthBeginView>) => void;
  let protectionAtBegin: unknown;
  vi.mocked(beginGatewayOAuth).mockImplementationOnce(() => {
    protectionAtBegin = {
      reservations: [...handoff.mock.calls],
      opener: reserved.opener,
      referrer: reserved.document.querySelector<HTMLMetaElement>(
        'meta[name="referrer"]',
      )?.content,
    };
    return new Promise((resolve) => {
      releaseBegin = resolve;
    });
  });
  const view = await mount();
  await startEnrollment();
  await waitFor(() => expect(beginGatewayOAuth).toHaveBeenCalledTimes(1));
  expect(protectionAtBegin).toEqual({
    reservations: [["about:blank", "_blank"]],
    opener: null,
    referrer: "no-referrer",
  });
  expect(reserved.location.replace).not.toHaveBeenCalled();
  expect(reserved.close).not.toHaveBeenCalled();
  const request = vi.mocked(beginGatewayOAuth).mock.calls[0]!;
  expect(request[0]).toBe(context);
  expect(request[1]).toEqual({
    nonce: expect.any(String),
    profileId: oauthProfileId,
    label: "New Codex",
    method: "browser",
  });
  const nonce = request[1].nonce;
  await act(async () =>
    releaseBegin({
      status: "ok",
      value: {
        operation: { nonce, state: "pending", cleanup: "unresolved" },
        authorizationURL: capability,
      },
    }),
  );
  await waitFor(() =>
    expect(reserved.location.replace).toHaveBeenCalledTimes(1),
  );
  expect(reserved.location.replace).toHaveBeenCalledWith(capability);
  expect(anchors).toHaveLength(1);
  expect(anchors[0]!.getAttribute("href")).toBeNull();
  expect(reserved.close).not.toHaveBeenCalled();
  expect(JSON.parse(sessionStorage.getItem(storageKey)!)).toEqual([nonce]);
  expect(
    storageWrites.mock.calls.every(([key, value]) => {
      const saved: unknown = JSON.parse(String(value));
      // Only nonces, and for each nonce the time it was started.
      return key.endsWith(":started")
        ? !!saved &&
            typeof saved === "object" &&
            Object.entries(saved).every(
              ([n, at]) =>
                /^[0-9a-f-]{36}$/.test(n) && Number.isSafeInteger(at),
            )
        : Array.isArray(saved) &&
            saved.every(
              (n) => typeof n === "string" && /^[0-9a-f-]{36}$/.test(n),
            );
    }),
  ).toBe(true);
  await screen.findByText("Waiting for completion");
  const completionDialog = await screen.findByRole("dialog", {
    name: "Complete authorization",
  });
  expect(within(completionDialog).getByText(/cannot return here/)).toBeTruthy();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  fireEvent.keyDown(completionDialog, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Check status" }));
  await waitFor(() =>
    expect(readGatewayOperation).toHaveBeenCalledWith(context, nonce),
  );
  expect(beginGatewayOAuth).toHaveBeenCalledTimes(1);
  expect(handoff).toHaveBeenCalledTimes(1);
  expect(reserved.location.replace).toHaveBeenCalledTimes(1);
  expect(submitGatewayApiKey).not.toHaveBeenCalled();
  assertNoCapability();
  view.rerender(
    <AccountGatewayControls
      bootstrap={{ context, page: { status: "ok", value: page } }}
    />,
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  const readsBeforeReplayCheck =
    vi.mocked(readGatewayOperation).mock.calls.length;
  fireEvent.click(screen.getByRole("button", { name: "Check status" }));
  await waitFor(() =>
    expect(readGatewayOperation).toHaveBeenCalledTimes(
      readsBeforeReplayCheck + 1,
    ),
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  view.unmount();
  await mount(); // UUID survives a reload; the capability does not.
  await screen.findByText("Waiting for completion");
  expect(beginGatewayOAuth).toHaveBeenCalledTimes(1);
  expect(handoff).toHaveBeenCalledTimes(1);
  expect(reserved.location.replace).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("dialog")).toBeNull();
  assertNoCapability();
});

test("fresh pending completion survives an unavailable Accounts refresh after its handoff is consumed", async () => {
  let releasePage!: (result: AccountsResult<AccountsPage>) => void;
  vi.mocked(listGatewayAccounts).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        releasePage = resolve;
      }),
  );
  await mount();
  await startEnrollment();
  const dialog = await screen.findByRole("dialog", {
    name: "Complete authorization",
  });
  await waitFor(() => expect(listGatewayAccounts).toHaveBeenCalledTimes(1));
  await act(async () => releasePage({ status: "unavailable" }));
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Connect Codex OAuth" }),
    ).toBeNull(),
  );
  expect(screen.getByRole("dialog", { name: "Complete authorization" })).toBe(
    dialog,
  );
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  fireEvent.keyDown(dialog, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const resume = screen.getByRole("button", {
    name: "Resume authorization",
  }) as HTMLButtonElement;
  expect(resume.disabled).toBe(false);
  fireEvent.click(resume);
  await screen.findByRole("dialog", { name: "Complete authorization" });
  expect(beginGatewayOAuth).toHaveBeenCalledTimes(1);
  expect(handoff).toHaveBeenCalledTimes(1);
  expect(reserved.location.replace).toHaveBeenCalledExactlyOnceWith(capability);
  expect(completeGatewayOAuth).not.toHaveBeenCalled();
  assertNoCapability();
  assertNoCallback();
});

// RED if callback ingress retains the DOM secret while awaiting, caches it,
// navigates to localhost, reflects a thrown diagnostic or automatically retries.
test("pending OAuth callback is cleared before ingress and lost ACK retains only safe readback", async () => {
  let rejectComplete!: (error: Error) => void;
  vi.mocked(completeGatewayOAuth).mockImplementationOnce(() => {
    assertNoCallback();
    return new Promise((_resolve, reject) => {
      rejectComplete = reject;
    });
  });
  await mount();
  await startEnrollment();
  await screen.findByText("Waiting for completion");
  const nonce = vi.mocked(beginGatewayOAuth).mock.calls[0]![1].nonce;
  const autoDialog = await screen.findByRole("dialog", {
    name: "Complete authorization",
  });
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  fireEvent.keyDown(autoDialog, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Resume authorization" }));
  const dialog = await screen.findByRole("dialog", {
    name: "Complete authorization",
  });
  expect(within(dialog).getByText(/cannot return here/)).toBeTruthy();
  fireEvent.change(
    within(dialog).getByLabelText(/Authorization result address(?: or code)?/),
    {
      target: { value: callbackURL },
    },
  );
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Complete authorization" }),
  );
  await waitFor(() => expect(completeGatewayOAuth).toHaveBeenCalledTimes(1));
  expect(completeGatewayOAuth).toHaveBeenCalledWith(context, {
    nonce,
    callbackURL,
  });
  assertNoCallback();
  await act(async () => rejectComplete(new Error(callbackURL)));
  await screen.findByText("Not confirmed yet");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Resume authorization" }),
  ).toBeNull();
  vi.mocked(readGatewayOperation).mockImplementation(
    async (_context, currentNonce) => safeOperation(currentNonce, "unknown"),
  );
  const readsBeforeStatus = vi.mocked(readGatewayOperation).mock.calls.length;
  fireEvent.click(screen.getByRole("button", { name: "Check status" }));
  await waitFor(() =>
    expect(readGatewayOperation).toHaveBeenCalledTimes(readsBeforeStatus + 1),
  );
  expect(readGatewayOperation).toHaveBeenLastCalledWith(context, nonce);
  expect(
    screen.queryByRole("button", { name: "Resume authorization" }),
  ).toBeNull();
  expect(JSON.parse(sessionStorage.getItem(storageKey)!)).toEqual([nonce]);
  expect(handoff).toHaveBeenCalledTimes(1);
  expect(reserved.location.replace).toHaveBeenCalledExactlyOnceWith(capability);
  expect(completeGatewayOAuth).toHaveBeenCalledTimes(1);
  assertNoCapability();
  assertNoCallback();
});

test("stale pending readback cannot rearm completion after a lost ACK", async () => {
  let releaseStatus!: (result: AccountsResult<AccountOperationView>) => void;
  let rejectComplete!: (error: Error) => void;
  vi.mocked(completeGatewayOAuth).mockImplementationOnce(() => {
    assertNoCallback();
    return new Promise((_resolve, reject) => {
      rejectComplete = reject;
    });
  });
  await mount();
  await startEnrollment();
  await screen.findByText("Waiting for completion");
  const nonce = vi.mocked(beginGatewayOAuth).mock.calls[0]![1].nonce;
  const autoDialog = await screen.findByRole("dialog");
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  fireEvent.keyDown(autoDialog, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  vi.mocked(readGatewayOperation).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        releaseStatus = resolve;
      }),
  );
  const readsBeforeStatus = vi.mocked(readGatewayOperation).mock.calls.length;
  fireEvent.click(screen.getByRole("button", { name: "Check status" }));
  await waitFor(() =>
    expect(readGatewayOperation).toHaveBeenCalledTimes(readsBeforeStatus + 1),
  );
  fireEvent.click(screen.getByRole("button", { name: "Resume authorization" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(
    within(dialog).getByLabelText(/Authorization result address(?: or code)?/),
    {
      target: { value: callbackURL },
    },
  );
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Complete authorization" }),
  );
  await waitFor(() => expect(completeGatewayOAuth).toHaveBeenCalledTimes(1));
  expect(
    (
      within(dialog).getByRole("button", {
        name: "Complete authorization",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  assertNoCallback();
  await act(async () => rejectComplete(new Error(callbackURL)));
  await screen.findByText("Not confirmed yet");
  expect(screen.queryByRole("dialog")).toBeNull();
  await act(async () => releaseStatus(safeOperation(nonce, "pending")));
  // Completion cancels the older status request before publishing its unknown
  // acknowledgment. A late pending response cannot rearm or even replace it.
  expect(screen.getByText("Not confirmed yet")).toBeTruthy();
  expect(screen.queryByText("Waiting for completion")).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Resume authorization" }),
  ).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(completeGatewayOAuth).toHaveBeenCalledTimes(1);
  assertNoCallback();
  assertNoCapability();
});

test("callback completion uses the saved nonce and stores only the safe acknowledgment", async () => {
  sessionStorage.setItem(storageKey, JSON.stringify([savedNonce]));
  vi.mocked(completeGatewayOAuth).mockImplementationOnce(
    async (_context, intent) => {
      assertNoCallback();
      return safeOperation(intent.nonce, "applied");
    },
  );
  await mount();
  await screen.findByText("Waiting for completion");
  fireEvent.click(screen.getByRole("button", { name: "Resume authorization" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(
    within(dialog).getByLabelText(/Authorization result address(?: or code)?/),
    {
      target: { value: callbackURL },
    },
  );
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Complete authorization" }),
  );
  await screen.findByText("Completed");
  expect(completeGatewayOAuth).toHaveBeenCalledExactlyOnceWith(context, {
    nonce: savedNonce,
    callbackURL,
  });
  expect(
    screen.queryByRole("button", { name: "Resume authorization" }),
  ).toBeNull();
  expect(beginGatewayOAuth).not.toHaveBeenCalled();
  expect(handoff).not.toHaveBeenCalled();
  expect(reserved.location.replace).not.toHaveBeenCalled();
  assertNoCallback();
});

// RED regression: treating lost Begin ACK as no effect, dropping its nonce, or
// retrying Begin rather than reading the same saved operation identity.
test("lost Begin ACK retains unknown nonce and reconciles only through safe readback", async () => {
  vi.mocked(beginGatewayOAuth).mockRejectedValueOnce(
    new Error("synthetic lost ACK"),
  );
  vi.mocked(readGatewayOperation).mockImplementation(async (_context, nonce) =>
    safeOperation(nonce, "unknown"),
  );
  await mount();
  await startEnrollment();
  await screen.findByText("Not confirmed yet");
  expect(screen.queryByRole("dialog")).toBeNull();
  const nonce = vi.mocked(beginGatewayOAuth).mock.calls[0]![1].nonce;
  expect(JSON.parse(sessionStorage.getItem(storageKey)!)).toEqual([nonce]);
  expect(handoff).toHaveBeenCalledWith("about:blank", "_blank");
  expect(reserved.close).toHaveBeenCalledTimes(1);
  expect(reserved.location.replace).not.toHaveBeenCalled();
  vi.mocked(readGatewayOperation).mockImplementation(async (_context, nonce) =>
    safeOperation(nonce),
  );
  fireEvent.click(screen.getByRole("button", { name: "Check status" }));
  await screen.findByText("Waiting for completion");
  expect(readGatewayOperation).toHaveBeenCalledWith(context, nonce);
  expect(beginGatewayOAuth).toHaveBeenCalledTimes(1);
  expect(handoff).toHaveBeenCalledTimes(1);
  expect(reserved.location.replace).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(submitGatewayApiKey).not.toHaveBeenCalled();
  assertNoCapability();
});

test("blocked tab skips Begin and leaves no phantom operation nonce", async () => {
  handoff.mockReturnValueOnce(null);
  await mount();
  await startEnrollment();
  await screen.findByText(/Allow popups.*Nothing was submitted/);
  expect(handoff).toHaveBeenCalledWith("about:blank", "_blank");
  expect(beginGatewayOAuth).not.toHaveBeenCalled();
  expect(storageWrites).not.toHaveBeenCalled();
  expect(sessionStorage.getItem(storageKey)).toBeNull();
  expect(screen.queryByText("Connection status")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(readGatewayOperation).not.toHaveBeenCalled();
  expect(reserved.location.replace).not.toHaveBeenCalled();
  assertNoCapability();
});

test("blank protection failure closes the tab before Begin or nonce reservation", async () => {
  vi.spyOn(reserved.document.head, "append").mockImplementationOnce(() => {
    throw new Error("synthetic document failure");
  });
  await mount();
  await startEnrollment();
  await screen.findByText(/Nothing was submitted/);
  expect(reserved.opener).toBeNull();
  expect(reserved.close).toHaveBeenCalledTimes(1);
  expect(reserved.location.replace).not.toHaveBeenCalled();
  expect(beginGatewayOAuth).not.toHaveBeenCalled();
  expect(storageWrites).not.toHaveBeenCalled();
  expect(sessionStorage.getItem(storageKey)).toBeNull();
  expect(screen.queryByText("Connection status")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  assertNoCapability();
});

test("failed nonce persistence closes the reserved tab without Begin", async () => {
  await mount();
  storageWrites.mockImplementationOnce(() => {
    throw new Error("storage denied");
  });
  await startEnrollment();
  await screen.findByText(
    "Could not preserve connection status. Nothing was submitted.",
  );
  expect(handoff).toHaveBeenCalledWith("about:blank", "_blank");
  expect(reserved.close).toHaveBeenCalledTimes(1);
  expect(reserved.location.replace).not.toHaveBeenCalled();
  expect(beginGatewayOAuth).not.toHaveBeenCalled();
  expect(sessionStorage.getItem(storageKey)).toBeNull();
  expect(screen.queryByText("Connection status")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  assertNoCapability();
});

test("denied Begin closes the blank and dismisses its safe operation nonce", async () => {
  vi.mocked(beginGatewayOAuth).mockResolvedValueOnce({ status: "denied" });
  await mount();
  await startEnrollment();
  await screen.findByText(/workspace owner or admin/);
  expect(reserved.close).toHaveBeenCalledTimes(1);
  expect(reserved.location.replace).not.toHaveBeenCalled();
  expect(JSON.parse(sessionStorage.getItem(storageKey)!)).toEqual([]);
  expect(screen.queryByText("Connection status")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(beginGatewayOAuth).toHaveBeenCalledTimes(1);
  assertNoCapability();
});

test("missing fresh URL closes the blank and retains pending readback without replay", async () => {
  vi.mocked(beginGatewayOAuth).mockImplementationOnce(
    async (_context, intent) => ({
      status: "ok",
      value: {
        operation: {
          nonce: intent.nonce,
          state: "pending",
          cleanup: "unresolved",
        },
      },
    }),
  );
  await mount();
  await startEnrollment();
  await screen.findByText("Waiting for completion");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(reserved.close).toHaveBeenCalledTimes(1);
  expect(reserved.location.replace).not.toHaveBeenCalled();
  const nonce = vi.mocked(beginGatewayOAuth).mock.calls[0]![1].nonce;
  expect(JSON.parse(sessionStorage.getItem(storageKey)!)).toEqual([nonce]);
  fireEvent.click(screen.getByRole("button", { name: "Check status" }));
  await waitFor(() =>
    expect(readGatewayOperation).toHaveBeenCalledWith(context, nonce),
  );
  expect(beginGatewayOAuth).toHaveBeenCalledTimes(1);
  expect(handoff).toHaveBeenCalledTimes(1);
  expect(reserved.location.replace).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
  assertNoCapability();
});

test("failed fresh navigation closes the tab and retains unknown readback without retry", async () => {
  vi.mocked(reserved.location.replace).mockImplementationOnce(() => {
    throw new Error("synthetic navigation failure");
  });
  vi.mocked(readGatewayOperation).mockImplementation(async (_context, nonce) =>
    safeOperation(nonce, "unknown"),
  );
  await mount();
  await startEnrollment();
  await screen.findByText("Not confirmed yet");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(reserved.close).toHaveBeenCalledTimes(1);
  expect(reserved.location.replace).toHaveBeenCalledExactlyOnceWith(capability);
  const nonce = vi.mocked(beginGatewayOAuth).mock.calls[0]![1].nonce;
  expect(JSON.parse(sessionStorage.getItem(storageKey)!)).toEqual([nonce]);
  fireEvent.click(screen.getByRole("button", { name: "Check status" }));
  await waitFor(() =>
    expect(readGatewayOperation).toHaveBeenCalledWith(context, nonce),
  );
  expect(beginGatewayOAuth).toHaveBeenCalledTimes(1);
  expect(handoff).toHaveBeenCalledTimes(1);
  expect(reserved.location.replace).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("dialog")).toBeNull();
  assertNoCapability();
});

// RED regression: OAuth rows get API-key reconnect, staging rows grant a binding,
// or a pending read is promoted without the gateway's active account descriptor.
test("OAuth rows hide API-key reconnect and become selectable only after an active descriptor", async () => {
  sessionStorage.setItem(storageKey, JSON.stringify([savedNonce]));
  page.accounts.push({
    ...row("active"),
    connectionId: "mimo-connection",
    label: "Workspace MiMo",
    profileId: "mimo",
    profileLabel: "MiMo",
    authKind: "api_key",
  });
  await mount();
  await screen.findByText("Waiting for completion");
  const oauthRow = screen
    .getByText("Workspace Codex")
    .closest("div.flex-wrap")! as HTMLElement;
  expect(
    within(oauthRow).queryByRole("button", { name: "Update API key" }),
  ).toBeNull();
  expect(
    screen.getAllByRole("button", { name: "Update API key" }),
  ).toHaveLength(1);
  const pendingBinding = within(oauthRow).getByRole("button", {
    name: "Add to this workspace",
  }) as HTMLButtonElement;
  expect(pendingBinding.disabled).toBe(true);
  fireEvent.click(pendingBinding);
  expect(bindGatewayAccount).not.toHaveBeenCalled();
  const dialog = await openConnectionDialog(/MiMo/);
  fireEvent.click(within(dialog).getByRole("combobox", { name: "Provider" }));
  expect(await screen.findByRole("option", { name: /MiMo/ })).toBeTruthy();
  expect(screen.getByRole("option", { name: /Codex/ })).toBeTruthy();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  fireEvent.keyDown(dialog, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const checkStatus = screen.getByRole("button", { name: "Check status" });
  await waitFor(() => expect(checkStatus).toHaveProperty("disabled", false));
  // Pending operations also poll every three seconds. Observe this manual
  // refresh and its result instead of assuming a total background read count.
  let finishPendingRead!: (
    result: AccountsResult<AccountOperationView>,
  ) => void;
  vi.mocked(readGatewayOperation).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishPendingRead = resolve;
      }),
  );
  const readsBeforeCheck = vi.mocked(readGatewayOperation).mock.calls.length;
  fireEvent.click(checkStatus);
  await waitFor(() =>
    expect(readGatewayOperation).toHaveBeenNthCalledWith(
      readsBeforeCheck + 1,
      context,
      savedNonce,
    ),
  );
  expect(checkStatus).toHaveProperty("disabled", true);
  await act(async () => finishPendingRead(safeOperation(savedNonce)));
  await waitFor(() => expect(checkStatus).toHaveProperty("disabled", false));
  expect(pendingBinding.disabled).toBe(true);
  page = { ...page, accounts: [row("active")] };
  vi.mocked(readGatewayOperation).mockResolvedValueOnce({
    status: "ok",
    value: {
      nonce: savedNonce,
      state: "applied",
      cleanup: "unresolved",
      account: row("active"),
    },
  });
  vi.mocked(bindGatewayAccount).mockResolvedValue({
    status: "ok",
    value: { label: "Workspace Codex" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Check status" }));
  await waitFor(() =>
    expect(
      (
        screen.getByRole("button", {
          name: "Add to this workspace",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Add to this workspace" }),
  );
  await waitFor(() => expect(bindGatewayAccount).toHaveBeenCalledTimes(1));
  expect(bindGatewayAccount).toHaveBeenCalledWith(context, {
    connectionId: "codex-connection",
    gatewayRevision: 1,
    mirrorRevision: 1,
    bindingRevision: 0,
  });
  expect(beginGatewayOAuth).not.toHaveBeenCalled();
  expect(submitGatewayApiKey).not.toHaveBeenCalled();
  expect(handoff).not.toHaveBeenCalled();
  assertNoCapability();
});

// Existing OAuth handoff also reconnects the exact displayed account, without
// API-key ingress or retaining the fresh capability in metadata/cache/storage.
test("OAuth reconnect reuses the ordinary handoff and original account revisions", async () => {
  page.accounts = [row("active")];
  page.profiles.find((p) => p.id === oauthProfileId)!.canReconnect = true;
  const view = await mount();
  fireEvent.click(
    screen.getByRole("button", { name: "Refresh Codex sign-in" }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Refresh Codex sign-in · Workspace Codex",
  });
  expect(within(dialog).queryByLabelText("Connection name")).toBeNull();
  await chooseBrowser(dialog);
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Sign in to Codex" }),
  );
  await waitFor(() => expect(beginGatewayOAuth).toHaveBeenCalledTimes(1));
  expect(vi.mocked(beginGatewayOAuth).mock.calls[0]).toEqual([
    context,
    {
      nonce: expect.any(String),
      connectionId: "codex-connection",
      gatewayRevision: 1,
      mirrorRevision: 1,
      method: "browser",
    },
  ]);
  await waitFor(() =>
    expect(reserved.location.replace).toHaveBeenCalledTimes(1),
  );
  await screen.findByRole("dialog", {
    name: "Complete authorization",
  });
  const rowElement = screen
    .getByText("Workspace Codex")
    .closest(".py-4") as HTMLElement;
  expect(within(rowElement).getByText("Waiting for completion")).toBeTruthy();
  expect(submitGatewayApiKey).not.toHaveBeenCalled();
  assertNoCapability();
  view.unmount();
  await mount();
  const restoredRow = screen
    .getByText("Workspace Codex")
    .closest(".py-4") as HTMLElement;
  expect(
    await within(restoredRow).findByText("Waiting for completion"),
  ).toBeTruthy();
  expect(beginGatewayOAuth).toHaveBeenCalledTimes(1);
  assertNoCapability();
});

test("a closed tab can explicitly recover the original reconnect without a new sign-in", async () => {
  page.accounts = [row("active")];
  page.profiles.find((p) => p.id === oauthProfileId)!.canReconnect = true;
  const view = await mount();
  fireEvent.click(
    screen.getByRole("button", { name: "Refresh Codex sign-in" }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Refresh Codex sign-in · Workspace Codex",
  });
  await chooseBrowser(dialog);
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Sign in to Codex" }),
  );
  await waitFor(() => expect(beginGatewayOAuth).toHaveBeenCalledTimes(1));
  const nonce = vi.mocked(beginGatewayOAuth).mock.calls[0]![1].nonce;
  assertNoCapability();
  view.unmount();
  sessionStorage.clear(); // A fresh tab has no per-tab state.
  vi.mocked(readGatewayOperation).mockClear();
  await mount();
  expect(readGatewayOperation).not.toHaveBeenCalled();
  const recoveredAccount = screen
    .getByText("Workspace Codex")
    .closest(".py-4") as HTMLElement;
  fireEvent.click(
    await within(recoveredAccount).findByRole("button", {
      name: "Check sign-in status",
    }),
  );
  await waitFor(() =>
    expect(readGatewayOperation).toHaveBeenCalledWith(context, nonce),
  );
  const rowElement = screen
    .getByText("Workspace Codex")
    .closest(".py-4") as HTMLElement;
  expect(
    await within(rowElement).findByText("Waiting for completion"),
  ).toBeTruthy();
  expect(beginGatewayOAuth).toHaveBeenCalledTimes(1);
  assertNoCapability();
});

test("a completed device sign-in is checked against its original reconnect after closing the tab", async () => {
  page.accounts = [row("active")];
  page.profiles.find((p) => p.id === oauthProfileId)!.canReconnect = true;
  vi.mocked(beginGatewayOAuth).mockImplementation(async (_context, intent) => ({
    status: "ok",
    value: {
      operation: {
        nonce: intent.nonce,
        state: "pending",
        oauthMethod: "device_code",
        cleanup: "unresolved",
      },
      deviceAuthorization: {
        userCode: "WXYZ-1234",
        verificationURL: "https://auth.openai.com/codex/device",
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        intervalSeconds: 3,
      },
    },
  }));
  const view = await mount();
  fireEvent.click(
    screen.getByRole("button", { name: "Refresh Codex sign-in" }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Refresh Codex sign-in · Workspace Codex",
  });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Sign in to Codex" }),
  );
  expect(await screen.findByText("WXYZ-1234")).toBeTruthy();
  const nonce = vi.mocked(beginGatewayOAuth).mock.calls[0]![1].nonce;
  expect(
    JSON.stringify({ ...sessionStorage, ...browserLocalStorage }),
  ).not.toContain("WXYZ-1234");
  view.unmount();
  sessionStorage.clear();
  vi.mocked(readGatewayOperation).mockResolvedValue(
    safeOperation(nonce, "applied"),
  );
  await mount();
  const account = screen
    .getByText("Workspace Codex")
    .closest(".py-4") as HTMLElement;
  fireEvent.click(
    await within(account).findByRole("button", {
      name: "Check sign-in status",
    }),
  );
  await waitFor(() =>
    expect(readGatewayOperation).toHaveBeenCalledWith(context, nonce),
  );
  expect(beginGatewayOAuth).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("WXYZ-1234")).toBeNull();
});

test("unreadable placement metadata does not prevent a reconnect", async () => {
  page.accounts = [row("active")];
  page.profiles.find((p) => p.id === oauthProfileId)!.canReconnect = true;
  sessionStorage.setItem(`${storageKey}:reconnect-targets`, "invalid json");
  await mount();
  fireEvent.click(
    screen.getByRole("button", { name: "Refresh Codex sign-in" }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Refresh Codex sign-in · Workspace Codex",
  });
  await chooseBrowser(dialog);
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Sign in to Codex" }),
  );
  await waitFor(() => expect(beginGatewayOAuth).toHaveBeenCalledTimes(1));
  const nonce = vi.mocked(beginGatewayOAuth).mock.calls[0]![1].nonce;
  expect(JSON.parse(sessionStorage.getItem(storageKey)!)).toContain(nonce);
  expect(
    JSON.parse(sessionStorage.getItem(`${storageKey}:reconnect-targets`)!),
  ).toEqual({
    [nonce]: "codex-connection",
  });
});

vi.mock("../../adapters/actions/account-lifecycle-actions", () => ({
  continueAccountLifecycleOperation: vi.fn(),
  mutateAccountLifecycle: vi.fn(),
  readAccountLifecycleOperation: vi.fn(),
}));

// Regression boundary: Begin may run once only, the fresh code survives hiding
// the modal, and a successful operation must be able to retry a failed list read.
test("an expired device code stops being offered without starting another sign-in", async () => {
  const api = personalApi();
  api.beginGatewayOAuth.mockImplementation(async (_scope, intent) => ({
    status: "ok",
    value: {
      operation: {
        nonce: intent.nonce,
        state: "pending",
        oauthMethod: "device_code",
        cleanup: "unresolved",
      },
      deviceAuthorization: {
        userCode: "EXPI-RING",
        verificationURL: "https://auth.openai.com/codex/device",
        expiresAt: new Date(Date.now() + 500).toISOString(),
        intervalSeconds: 3,
      },
    },
  }));
  render(
    <AccountGatewayControls
      bootstrap={{ context, page: { status: "ok", value: page } }}
      api={api}
      connectOnly
    />,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Sign in to Codex" }),
  );
  await screen.findByText("EXPI-RING");
  await screen.findByText(/This code has expired/, {}, { timeout: 3000 });
  expect(screen.queryByText("EXPI-RING")).toBeNull();
  expect(screen.queryByRole("link", { name: "Open OpenAI" })).toBeNull();
  expect(api.beginGatewayOAuth).toHaveBeenCalledTimes(1);
});

// Regression: a new sign-in of an already connected provider account ends
// unconfirmed forever (the Gateway binds one provider identity to one
// connection). Check status cannot change that; point to the existing one.
test("an unconfirmed new sign-in offers to refresh the existing connection instead of waiting", async () => {
  page.accounts = [
    { ...row("active"), label: "main Codex" },
    // Left by the failed sign-in itself: refreshing it can never succeed.
    {
      ...row("quarantined"),
      connectionId: "never-connected",
      label: "failed Codex",
    },
  ];
  page.profiles.find((p) => p.id === oauthProfileId)!.canReconnect = true;
  const api = {
    ...personalApi(),
    pollGatewayOAuth: vi
      .fn<NonNullable<AccountGatewayManagementApi["pollGatewayOAuth"]>>()
      .mockImplementation(async (_scope, nonce) => ({
        status: "ok",
        value: {
          nonce,
          state: "unknown",
          oauthMethod: "device_code",
          cleanup: "unresolved",
        },
      })),
  };
  api.readGatewayOperation.mockImplementation(async (_scope, nonce) => ({
    status: "ok",
    value: {
      nonce,
      state: "unknown",
      oauthMethod: "device_code",
      cleanup: "unresolved",
    },
  }));
  api.beginGatewayOAuth.mockImplementation(async (_scope, intent) => ({
    status: "ok",
    value: {
      operation: {
        nonce: intent.nonce,
        state: "pending",
        oauthMethod: "device_code",
        cleanup: "unresolved",
      },
      deviceAuthorization: {
        userCode: "WXYZ-1234",
        verificationURL: "https://auth.openai.com/codex/device",
        expiresAt: new Date(Date.now() + 600000).toISOString(),
        intervalSeconds: 1,
      },
    },
  }));
  render(
    <AccountGatewayControls
      bootstrap={{ context, page: { status: "ok", value: page } }}
      api={api}
      managementScope="personal"
      connectOnly
    />,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Sign in to Codex" }),
  );
  await screen.findByText(
    /each login can be connected only once/,
    {},
    { timeout: 5000 },
  );
  expect(screen.getByText("Not connected")).toBeTruthy();
  // The form stays available to sign in with a different login.
  expect(
    screen.getAllByRole("button", { name: "Sign in to Codex" }),
  ).toHaveLength(1);
  // Refreshing an existing connection is a secondary, explicit choice.
  expect(screen.queryByText("main Codex")).toBeNull();
  fireEvent.click(
    screen.getByRole("button", {
      name: "I used a login that is already connected",
    }),
  );
  expect(screen.getByText("main Codex")).toBeTruthy();
  expect(screen.queryByText("failed Codex")).toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: "Refresh Codex sign-in" }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Refresh Codex sign-in · main Codex",
  });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Sign in to Codex" }),
  );
  await waitFor(() => expect(api.beginGatewayOAuth).toHaveBeenCalledTimes(2));
  expect(api.beginGatewayOAuth.mock.calls[1]![1]).toMatchObject({
    connectionId: "codex-connection",
    gatewayRevision: 1,
    mirrorRevision: 1,
  });
});

// Regression: an unconfirmed request saved by an earlier visit replaced the
// whole Add account form, and Hide/Check status could not bring it back.
test("a saved unconfirmed request never replaces the connect form and hides itself once stale", async () => {
  const old = "8f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b";
  const recent = "1a2b3c4d-5e6f-4a1b-9c2d-3e4f5a6b7c8d";
  const personalKey = "rr-c3-account-operations:personal:workspace-user";
  sessionStorage.setItem(personalKey, JSON.stringify([old, recent]));
  // The recent one has a start time; the old one predates the record.
  sessionStorage.setItem(
    `${personalKey}:started`,
    JSON.stringify({ [recent]: Date.now() - 60_000 }),
  );
  const api = personalApi();
  api.readGatewayOperation.mockImplementation(async (_scope, nonce) => ({
    status: "ok",
    value: { nonce, state: "unknown", cleanup: "unresolved" },
  }));
  render(
    <AccountGatewayControls
      bootstrap={{ context, page: { status: "ok", value: page } }}
      api={api}
      managementScope="personal"
      connectOnly
    />,
  );
  // The latest request is shown as a status line above a usable form.
  await screen.findByText("Not confirmed yet");
  expect(
    await screen.findByRole("button", { name: "Sign in to Codex" }),
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Cancel sign-in" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Hide" }));
  await waitFor(() =>
    expect(JSON.parse(sessionStorage.getItem(personalKey)!)).toEqual([old]),
  );
  expect(screen.getByRole("button", { name: "Sign in to Codex" })).toBeTruthy();
});

test("a stale unconfirmed request in the status list hides itself", async () => {
  const old = "8f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b";
  const personalKey = "rr-c3-account-operations:personal:workspace-user";
  sessionStorage.setItem(personalKey, JSON.stringify([old]));
  const api = personalApi();
  api.readGatewayOperation.mockImplementation(async (_scope, nonce) => ({
    status: "ok",
    value: { nonce, state: "unknown", cleanup: "unresolved" },
  }));
  render(
    <AccountGatewayControls
      bootstrap={{ context, page: { status: "ok", value: page } }}
      api={api}
      managementScope="personal"
    />,
  );
  await waitFor(() => expect(api.readGatewayOperation).toHaveBeenCalled());
  await waitFor(() =>
    expect(JSON.parse(sessionStorage.getItem(personalKey)!)).toEqual([]),
  );
  expect(screen.queryByText("Not confirmed yet")).toBeNull();
});

test("device sign-in stays in one dialog, polls through promotion and recovers unavailable account details without replay", async () => {
  const code = "ABCD-EFGH";
  const poll = vi
    .fn<NonNullable<AccountGatewayManagementApi["pollGatewayOAuth"]>>()
    .mockImplementation(async (_context, nonce) => {
      const account = { ...row("active"), label: "Device Codex" };
      vi.mocked(readGatewayOperation).mockResolvedValue({
        status: "ok",
        value: {
          nonce,
          state: "applied",
          oauthMethod: "device_code",
          account,
          cleanup: "unresolved",
        },
      });
      return {
        status: "ok",
        value: {
          nonce,
          state: "applied",
          oauthMethod: "device_code",
          account,
          cleanup: "unresolved",
        },
      };
    });
  vi.mocked(beginGatewayOAuth).mockImplementation(async (_context, intent) => {
    expect(JSON.parse(sessionStorage.getItem(storageKey)!)).toContain(
      intent.nonce,
    );
    vi.mocked(listGatewayAccounts).mockResolvedValue({ status: "unavailable" });
    return {
      status: "ok",
      value: {
        operation: {
          nonce: intent.nonce,
          state: "pending",
          oauthMethod: "device_code",
          cleanup: "unresolved",
        },
        deviceAuthorization: {
          userCode: code,
          verificationURL: "https://auth.openai.com/codex/device",
          expiresAt: new Date(Date.now() + 60000).toISOString(),
          intervalSeconds: 1,
        },
      },
    };
  });
  const api = {
    listGatewayAccounts,
    mutateGatewayAccount,
    submitGatewayApiKey,
    readGatewayOperation,
    beginGatewayOAuth,
    completeGatewayOAuth,
    pollGatewayOAuth: poll,
  };
  render(
    <AccountsAddDialog
      workspaceName="Test workspace"
      personalConnect={
        <AccountGatewayControls
          bootstrap={{ context, page: { status: "ok", value: page } }}
          api={api}
          connectOnly
        />
      }
      organizationConnect={<p>Organization account</p>}
    />,
  );
  expect(beginGatewayOAuth).not.toHaveBeenCalled();
  expect(poll).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Add account" }));
  let dialog = await screen.findByRole("dialog", { name: "Add account" });
  const start = within(dialog).getByRole("button", {
    name: "Sign in to Codex",
  });
  await waitFor(() =>
    expect((start as HTMLButtonElement).disabled).toBe(false),
  );
  expect(
    within(dialog).getByRole("combobox", { name: "Sign-in method" })
      .textContent,
  ).toContain("Device code");
  expect(
    within(dialog)
      .getByRole("link", { name: "ChatGPT Settings → Security" })
      .getAttribute("href"),
  ).toBe("https://chatgpt.com/settings/security");
  fireEvent.click(start);
  await within(dialog).findByText(code);
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  expect(handoff).not.toHaveBeenCalled();
  expect(beginGatewayOAuth).toHaveBeenCalledTimes(1);
  expect(vi.mocked(beginGatewayOAuth).mock.calls[0]![1]).toMatchObject({
    method: "device_code",
  });
  expect(
    within(dialog).queryByText(/could not confirm this connection/),
  ).toBeNull();
  fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Add account" }));
  dialog = await screen.findByRole("dialog", { name: "Add account" });
  expect(within(dialog).getByText(code)).toBeTruthy();
  await waitFor(() => expect(poll).toHaveBeenCalledTimes(1), { timeout: 5000 });
  await within(dialog).findByText("Completed");
  expect(within(dialog).queryByText(code)).toBeNull();
  expect(
    within(dialog).queryByRole("button", { name: "Check status" }),
  ).toBeNull();
  expect(within(dialog).getByText("Device Codex")).toBeTruthy();
  const retry = await within(dialog).findByRole("button", {
    name: "Refresh account details",
  });
  vi.mocked(listGatewayAccounts).mockResolvedValue({
    status: "ok",
    value: { ...page, accounts: [{ ...row("active"), label: "Device Codex" }] },
  });
  fireEvent.click(retry);
  await waitFor(() =>
    expect(
      within(dialog).queryByRole("button", { name: "Refresh account details" }),
    ).toBeNull(),
  );
  expect(beginGatewayOAuth).toHaveBeenCalledTimes(1);
  expect(completeGatewayOAuth).not.toHaveBeenCalled();
  const cache = [...clients].map(caches).join("\n");
  expect(cache).not.toContain(code);
  expect(cache).not.toContain("deviceAuthorization");
  expect(JSON.stringify(storageWrites.mock.calls)).not.toContain(code);
});

test("unavailable management refresh retains safe rows with disabled actions while denied clears them", async () => {
  page.accounts = [row("active")];
  await mount();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  vi.mocked(listGatewayAccounts).mockResolvedValue({ status: "unavailable" });
  fireEvent.click(screen.getByRole("button", { name: "Refresh connections" }));
  await screen.findByText(/Connection details could not be refreshed/);
  expect(screen.getByText("Workspace Codex")).toBeTruthy();
  expect(
    (screen.getByRole("button", { name: "Rename" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  vi.mocked(listGatewayAccounts).mockResolvedValue({ status: "denied" });
  fireEvent.click(screen.getByRole("button", { name: "Refresh connections" }));
  await waitFor(() => expect(screen.queryByText("Workspace Codex")).toBeNull());
});

// The legacy OAuth profile remains readable for diagnostics, but no new
// subscription-token flow may be advertised in either Accounts scope.
test.each(["workspace", "personal"] as const)(
  "Claude %s has no centralized subscription OAuth enrollment",
  async (managementScope) => {
    page.profiles = [
      {
        id: "anthropic-claude-oauth-messages-v1",
        label: "Claude",
        provider: "claude",
        authKind: "oauth",
        canReconnect: true,
        oauthMethods: ["browser"],
        protocol: "openai-responses",
        models: ["claude-sonnet-4-6"],
      },
    ];
    page.accounts = [];
    const api = personalApi();
    render(
      <AccountGatewayControls
        bootstrap={{ context, page: { status: "ok", value: page } }}
        api={api}
        managementScope={managementScope}
      />,
    );
    await screen.findByRole("button", { name: "Refresh connections" });
    expect(
      screen.queryByRole("button", { name: /Add account|Connect account/ }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Sign in to Claude" }),
    ).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Provider" })).toBeNull();
    expect(api.beginGatewayOAuth).not.toHaveBeenCalled();
    expect(api.completeGatewayOAuth).not.toHaveBeenCalled();
  },
);

test.each([
  ["kimi", "Kimi Code", "Kimi Code", "https://www.kimi.com/code/console"],
  ["glm", "GLM", "Coding Plan", "https://z.ai/manage-apikey/apikey-list"],
  ["minimax", "MiniMax", "M Plan", "https://platform.minimax.io/console/plan"],
] as const)(
  "%s connects a subscription key without transport setup or cached secrets",
  async (provider, label, planLabel, keyURL) => {
    page.accounts = [];
    page.profiles = [
      {
        id: `${provider}-qualified-profile`,
        label,
        provider: "codex",
        authKind: "api_key",
        protocol: "openai-responses",
        models: ["qualified-model"],
        connection: {
          provider,
          planLabel,
          regionLabel: "Global",
          completionInputKind: "none",
          limitsContract: "account-limits/v2",
          modelSettings: [],
        },
      },
    ];
    const api = personalApi();
    render(
      <AccountGatewayControls
        connectOnly
        managementScope="personal"
        api={api}
        bootstrap={{ context, page: { status: "ok", value: page } }}
      />,
    );
    const field = await screen.findByLabelText(/Subscription key/);
    expect(
      screen.getByRole("link", { name: "Get key" }).getAttribute("href"),
    ).toBe(keyURL);
    expect(
      screen.queryByLabelText(/Base URL|Sign-in method|Provider profile/),
    ).toBeNull();
    const secret = `synthetic-${provider}-subscription-secret`;
    fireEvent.change(field, { target: { value: secret } });
    const connect = screen.getByRole("button", { name: "Connect account" });
    await waitFor(() =>
      expect((connect as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(connect);
    await waitFor(() =>
      expect(api.submitGatewayApiKey).toHaveBeenCalledTimes(1),
    );
    expect(api.submitGatewayApiKey.mock.calls[0]).toEqual([
      context,
      expect.objectContaining({
        profileId: `${provider}-qualified-profile`,
        kind: "connect",
      }),
      secret,
    ]);
    for (const client of clients) expect(caches(client)).not.toContain(secret);
    expect(JSON.stringify(storageWrites.mock.calls)).not.toContain(secret);
    expect((field as HTMLInputElement).value).toBe("");
  },
);

test("a connection started in the Add dialog also shows its status in the list beside it", async () => {
  page.accounts = [];
  page.profiles = [
    {
      id: "kimi-qualified-profile",
      label: "Kimi Code",
      provider: "codex",
      authKind: "api_key",
      protocol: "openai-responses",
      models: ["qualified-model"],
      connection: {
        provider: "kimi",
        planLabel: "Kimi Code",
        regionLabel: "Global",
        completionInputKind: "none",
        limitsContract: "account-limits/v2",
        modelSettings: [],
      },
    },
  ];
  const api = personalApi();
  const bootstrap = { context, page: { status: "ok" as const, value: page } };
  render(
    <>
      <section aria-label="List">
        <AccountGatewayControls
          managementScope="personal"
          api={api}
          bootstrap={bootstrap}
        />
      </section>
      <section aria-label="Dialog">
        <AccountGatewayControls
          connectOnly
          managementScope="personal"
          api={api}
          bootstrap={bootstrap}
        />
      </section>
    </>,
  );
  const list = screen.getByRole("region", { name: "List" });
  const dialog = screen.getByRole("region", { name: "Dialog" });
  await within(list).findByRole("button", { name: "Refresh connections" });
  expect(within(list).queryByText("Connection status")).toBeNull();
  fireEvent.change(await within(dialog).findByLabelText(/Subscription key/), {
    target: { value: "synthetic-kimi-subscription-secret" },
  });
  const connect = within(dialog).getByRole("button", {
    name: "Connect account",
  });
  await waitFor(() =>
    expect((connect as HTMLButtonElement).disabled).toBe(false),
  );
  fireEvent.click(connect);
  await waitFor(() => expect(api.submitGatewayApiKey).toHaveBeenCalledTimes(1));
  expect(await within(list).findByText("Connection status")).toBeTruthy();
  expect(api.submitGatewayApiKey).toHaveBeenCalledTimes(1);
});

test.each(["authorization_code", "callback_url"] as const)(
  "Grok's saved %s grammar survives reload and clears pasted input without guessing its representation",
  async (inputKind) => {
    page.profiles = [
      {
        id: "grok-subscription-responses-oauth-v1",
        label: "Grok",
        provider: "codex",
        authKind: "oauth",
        oauthMethods: ["browser"],
        protocol: "openai-responses",
        models: ["qualified-grok"],
        connection: {
          provider: "grok",
          planLabel: "Subscription",
          regionLabel: "Global",
          completionInputKind: "authorization_code",
          limitsContract: "account-limits/v2",
          modelSettings: [],
        },
      },
    ];
    page.accounts = [];
    sessionStorage.setItem(storageKey, JSON.stringify([savedNonce]));
    vi.mocked(readGatewayOperation).mockResolvedValue({
      status: "ok",
      value: {
        nonce: savedNonce,
        state: "pending",
        cleanup: "unresolved",
        oauthMethod: "browser",
        completion: { providerLabel: "Grok", inputKind },
      },
    });
    vi.mocked(completeGatewayOAuth).mockResolvedValue(
      safeOperation(savedNonce, "applied"),
    );
    render(
      <AccountGatewayControls
        connectOnly
        bootstrap={{ context, page: { status: "ok", value: page } }}
      />,
    );
    const field = await screen.findByLabelText(
      inputKind === "authorization_code"
        ? "Authorization code"
        : "Authorization result address",
    );
    const pasted =
      inputKind === "authorization_code"
        ? "synthetic-grok-plain-code"
        : `looks-like-code#${"a".repeat(64)}`;
    fireEvent.change(field, { target: { value: pasted } });
    fireEvent.click(
      screen.getByRole("button", { name: "Complete authorization" }),
    );
    await waitFor(() =>
      expect(completeGatewayOAuth).toHaveBeenCalledWith(context, {
        nonce: savedNonce,
        ...(inputKind === "authorization_code"
          ? { authorizationCode: pasted }
          : { callbackURL: pasted }),
      }),
    );
    expect((field as HTMLInputElement).value).toBe("");
    for (const client of clients) expect(caches(client)).not.toContain(pasted);
    expect(JSON.stringify(storageWrites.mock.calls)).not.toContain(pasted);
  },
);

test("Grok offers one browser sign-in with no OpenAI setup or method wizard", async () => {
  page.profiles = [
    {
      id: "grok-subscription-responses-oauth-v1",
      label: "Grok",
      provider: "codex",
      authKind: "oauth",
      oauthMethods: ["browser"],
      protocol: "openai-responses",
      models: ["qualified-grok"],
      connection: {
        provider: "grok",
        planLabel: "Subscription",
        regionLabel: "Global",
        completionInputKind: "authorization_code",
        limitsContract: "account-limits/v2",
        modelSettings: [],
      },
    },
  ];
  page.accounts = [];
  render(
    <AccountGatewayControls
      connectOnly
      bootstrap={{ context, page: { status: "ok", value: page } }}
    />,
  );
  const signIn = await screen.findByRole("button", { name: "Sign in to Grok" });
  expect(screen.queryByRole("combobox", { name: "Sign-in method" })).toBeNull();
  expect(screen.queryByText(/ChatGPT Settings/)).toBeNull();
  expect(screen.queryByLabelText(/API key|Subscription key/)).toBeNull();
  await waitFor(() =>
    expect((signIn as HTMLButtonElement).disabled).toBe(false),
  );
  fireEvent.click(signIn);
  await waitFor(() => expect(beginGatewayOAuth).toHaveBeenCalledTimes(1));
  expect(vi.mocked(beginGatewayOAuth).mock.calls[0]![1]).toMatchObject({
    profileId: "grok-subscription-responses-oauth-v1",
    method: "browser",
  });
  expect(handoff).toHaveBeenCalledTimes(1);
  await screen.findByLabelText("Authorization code");
  assertNoCapability();
});

test("legacy browser readback without presentation submits one neutral authorization result unchanged", async () => {
  sessionStorage.setItem(storageKey, JSON.stringify([savedNonce]));
  vi.mocked(readGatewayOperation).mockResolvedValue({
    status: "ok",
    value: {
      nonce: savedNonce,
      state: "pending",
      oauthMethod: "browser",
      cleanup: "unresolved",
    },
  });
  vi.mocked(completeGatewayOAuth).mockResolvedValue(
    safeOperation(savedNonce, "applied"),
  );
  render(
    <AccountGatewayControls
      bootstrap={{ context, page: { status: "ok", value: page } }}
    />,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Resume authorization" }),
  );
  const field = await screen.findByLabelText(
    "Callback URL or authorization code",
  );
  const authorizationResult = `synthetic-legacy-code#${"a".repeat(64)}`;
  fireEvent.change(field, { target: { value: authorizationResult } });
  fireEvent.click(
    screen.getByRole("button", { name: "Complete authorization" }),
  );
  await waitFor(() =>
    expect(completeGatewayOAuth).toHaveBeenCalledWith(context, {
      nonce: savedNonce,
      authorizationResult,
    }),
  );
  expect((field as HTMLInputElement).value).toBe("");
  for (const client of clients)
    expect(caches(client)).not.toContain(authorizationResult);
  expect(JSON.stringify(storageWrites.mock.calls)).not.toContain(
    authorizationResult,
  );
});

test("delayed Grok reconnect resumes browser enrollment with the same nonce after fences, never a key form", async () => {
  const personalStorage = "rr-c3-account-operations:personal:workspace-user";
  sessionStorage.setItem(personalStorage, JSON.stringify([savedNonce]));
  page.profiles = [
    {
      id: "grok-subscription-responses-oauth-v1",
      label: "Grok",
      provider: "codex",
      authKind: "oauth",
      canReconnect: true,
      oauthMethods: ["browser"],
      protocol: "openai-responses",
      models: ["grok-4.7"],
      connection: {
        provider: "grok",
        planLabel: "Subscription",
        regionLabel: "Global",
        completionInputKind: "authorization_code",
        limitsContract: "account-limits/v2",
        modelSettings: [],
      },
    },
  ];
  page.accounts = [];
  const api = personalApi();
  const pending: AccountsResult<AccountOperationView> = {
    status: "ok",
    value: {
      nonce: savedNonce,
      state: "pending",
      cleanup: "unresolved",
      completion: { providerLabel: "Grok", inputKind: "authorization_code" },
    },
  };
  const ready: AccountsResult<AccountOperationView> = {
    status: "ok",
    value: {
      ...pending.value,
      resume: {
        kind: "reconnect",
        connectionId: "own-grok",
        profileId: page.profiles[0]!.id,
        gatewayRevision: 17,
        mirrorRevision: 4,
      },
    },
  };
  api.readGatewayOperation.mockResolvedValue(pending);
  api.beginGatewayOAuth.mockImplementation(async () => ({
    status: "ok",
    value: {
      operation: {
        nonce: savedNonce,
        state: "pending",
        cleanup: "unresolved",
        oauthMethod: "browser",
        completion: { providerLabel: "Grok", inputKind: "authorization_code" },
      },
      authorizationURL: capability,
    },
  }));
  render(
    <AccountGatewayControls
      managementScope="personal"
      api={api}
      bootstrap={{ context, page: { status: "ok", value: page } }}
    />,
  );
  await screen.findByRole("button", { name: "Check status" });
  expect(screen.queryByRole("button", { name: "Continue sign-in" })).toBeNull();
  await waitFor(() =>
    expect(
      (
        screen.getByRole("button", {
          name: "Check status",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false),
  );
  api.readGatewayOperation.mockResolvedValue(ready);
  fireEvent.click(screen.getByRole("button", { name: "Check status" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Continue sign-in" }),
  );
  await waitFor(() => expect(api.beginGatewayOAuth).toHaveBeenCalledTimes(1));
  expect(api.beginGatewayOAuth).toHaveBeenCalledWith(context, {
    nonce: savedNonce,
    method: "browser",
    connectionId: "own-grok",
    gatewayRevision: 17,
    mirrorRevision: 4,
  });
  expect(api.submitGatewayApiKey).not.toHaveBeenCalled();
  expect(
    screen.queryByRole("button", { name: "Continue key update" }),
  ).toBeNull();
  expect(JSON.parse(sessionStorage.getItem(personalStorage)!)).toEqual([
    savedNonce,
  ]);
  expect(handoff).toHaveBeenCalledTimes(1);
  await screen.findByLabelText("Authorization code");
  assertNoCapability();
});

// The custom row slot is also used by the personal-account list. Render its
// real limit line so the bootstrap privacy contract is exercised with real caches.
function BootstrapLimitsRow({ account }: { account: AccountView }) {
  const read = useContext(AccountLimitsReadContext)!;
  return (
    <AccountLimitsLine
      refresh={refreshAccountLimits}
      scope={read.scope}
      context={read.context}
      client={read.client}
      connectionId={account.connectionId}
      initialData={account.limits}
      blocked={Boolean(
        read.denied ||
        read.removed?.has(account.connectionId) ||
        (read.replacingBootstrap && !read.allowed?.has(account.connectionId)),
      )}
    />
  );
}

test("bootstrap replacement blocks removed metrics until publication, then permits newly connected accounts", async () => {
  const client = new QueryClient();
  clients.add(client);
  const limits: NonNullable<AccountView["limits"]> = {
    status: "snapshot",
    fetchedAt: "2026-10-22T10:00:00.000Z",
    displayToken: "bootstrap-regression",
    refreshAvailable: false,
    scope: "subscription",
    windows: [
      {
        label: "5h",
        durationSeconds: 18000,
        usedPercent: 25,
        remainingPercent: 75,
        progressPercent: 25,
        observedAt: "2026-10-22T10:00:00.000Z",
        resetAt: null,
        stale: false,
        reason: null,
      },
    ],
  };
  const old = { ...row("active"), limits };
  const initial = {
    status: "ok" as const,
    value: { ...page, accounts: [old] },
  };
  const replacement = {
    status: "ok" as const,
    value: { ...page, accounts: [] },
  };
  const draw = (bootstrapPage: typeof initial) => (
    <AccountGatewayControls
      queryClient={client}
      bootstrap={{ context, page: bootstrapPage }}
      renderAccounts={(accounts) =>
        (accounts.length ? accounts : [old]).map((account) => (
          <BootstrapLimitsRow key={account.connectionId} account={account} />
        ))
      }
    />
  );
  const view = render(draw(initial));
  await screen.findByRole("progressbar");
  // Finish initial publication before deferring the replacement cleanup.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let finishLatest!: () => void;
  const latestPending = new Promise<void>((resolve) => {
    finishLatest = resolve;
  });
  const cancelQueries = client.cancelQueries.bind(client);
  let replacements = 0;
  vi.spyOn(client, "cancelQueries").mockImplementation((filters, options) =>
    filters?.queryKey?.[0] === "gateway-accounts"
      ? ++replacements === 1
        ? pending
        : latestPending
      : cancelQueries(filters, options),
  );
  view.rerender(draw(replacement));
  expect(screen.queryByRole("progressbar")).toBeNull();
  // Supersede the pending replacement. Its late completion cannot open the
  // latest bootstrap fence, even when both pages contain no accounts.
  view.rerender(draw({ ...replacement, value: { ...replacement.value } }));
  await act(async () => {
    client.setQueryData(["gateway-accounts", "workspace-user", "page", null], {
      pages: [initial],
      pageParams: [null],
    });
    finish();
    await pending;
  });
  expect(screen.queryByRole("progressbar")).toBeNull();
  await screen.findByText("Limits unavailable while connection changes");
  await act(async () => {
    finishLatest();
    await latestPending;
  });
  await waitFor(() =>
    expect(
      screen.queryByText("Limits unavailable while connection changes"),
    ).toBeNull(),
  );
  // A later authorized enrollment is absent from the original SSR allowlist.
  const connected = { ...old, connectionId: "new-subscription" };
  await act(async () => {
    client.setQueryData(["gateway-accounts", "workspace-user", "page", null], {
      pages: [{ status: "ok", value: { ...page, accounts: [connected] } }],
      pageParams: [null],
    });
  });
  expect(await screen.findByRole("progressbar")).toBeTruthy();
  expect(
    screen.queryByText("Limits unavailable while connection changes"),
  ).toBeNull();
});

test("a GLM key receipt uses authorized account metadata and points to Access like any plan", async () => {
  const api = personalApi();
  const account: AccountView = {
    ...row("active"),
    label: "Personal GLM",
    authKind: "api_key",
    connection: {
      provider: "glm",
      planLabel: "Coding Plan",
      regionLabel: "Global",
      completionInputKind: "none",
      limitsContract: "account-limits/v2",
      modelSettings: [],
    },
  };
  sessionStorage.setItem(
    "rr-c3-account-operations:personal:workspace-user",
    JSON.stringify([savedNonce]),
  );
  api.readGatewayOperation.mockResolvedValue({
    status: "ok",
    value: {
      nonce: savedNonce,
      state: "applied",
      cleanup: "unresolved",
      account,
    },
  });
  render(
    <AccountGatewayControls
      managementScope="personal"
      api={api}
      bootstrap={{ context, page: { status: "ok", value: page } }}
    />,
  );
  const receipt = (await screen.findByText("Personal GLM")).closest(
    '[role="status"]',
  )!;
  expect(receipt.textContent).toContain(
    "Organization access can be granted separately via Access.",
  );
  expect(receipt.textContent).not.toContain("Personal use");
});

test("only a connect started in this workspace is added to it, once, or says why not", async () => {
  const api = personalApi();
  const renameNonce = "1b0f6a3e-58f4-4c1e-9a43-3c6c2d1f0b7a";
  const elsewhereNonce = "6c1d1a52-31f2-4b8e-8f0c-2b8f1e6b5a90";
  const key = "rr-c3-account-operations:personal:workspace-user";
  sessionStorage.setItem(
    key,
    JSON.stringify([renameNonce, elsewhereNonce, savedNonce]),
  );
  // A rename has no record; a connect from another workspace is not moved here.
  sessionStorage.setItem(
    `${key}:connect-workspaces`,
    JSON.stringify({
      [savedNonce]: "workspace-current",
      [elsewhereNonce]: "workspace-other",
    }),
  );
  api.readGatewayOperation.mockImplementation(async (_context, nonce) => ({
    status: "ok",
    value: {
      nonce,
      state: "applied",
      cleanup: "unresolved",
      account: { ...row("active"), label: `Codex ${nonce.slice(0, 4)}` },
    },
  }));
  const addToWorkspace = vi.fn(async () => ({
    status: "ok" as const,
    value: {
      status: "not_attached" as const,
      reason: "not_permitted" as const,
    },
  }));
  render(
    <AccountGatewayControls
      managementScope="personal"
      api={api}
      workspaceId="workspace-current"
      addToWorkspace={addToWorkspace}
      bootstrap={{ context, page: { status: "ok", value: page } }}
    />,
  );
  expect(
    await screen.findByText(
      "Not added to this workspace. Only workspace owners and admins can add their own connections. It stays in your connections.",
    ),
  ).toBeTruthy();
  await waitFor(() =>
    expect(api.readGatewayOperation).toHaveBeenCalledTimes(3),
  );
  expect(addToWorkspace).toHaveBeenCalledExactlyOnceWith(savedNonce);
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
});

test("a fresh personal connect records the workspace it was started in", async () => {
  const api = personalApi();
  const addToWorkspace = vi.fn(async () => ({
    status: "ok" as const,
    value: { status: "attached" as const, bindingId: "org-binding" },
  }));
  render(
    <AccountGatewayControls
      managementScope="personal"
      api={api}
      workspaceId="workspace-current"
      addToWorkspace={addToWorkspace}
      bootstrap={{ context, page: { status: "ok", value: page } }}
    />,
  );
  const dialog = await openConnectionDialog(/MiMo/);
  fireEvent.change(within(dialog).getByLabelText("API key"), {
    target: { value: "synthetic-personal-key" },
  });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Connect account" }),
  );
  expect(
    await screen.findByText(
      "Added to this workspace. Choose it in Review providers to use it for reviews.",
    ),
  ).toBeTruthy();
  const key = "rr-c3-account-operations:personal:workspace-user";
  const [nonce] = JSON.parse(sessionStorage.getItem(key) ?? "[]") as string[];
  expect(
    JSON.parse(sessionStorage.getItem(`${key}:connect-workspaces`) ?? "{}"),
  ).toEqual({ [nonce!]: "workspace-current" });
  expect(addToWorkspace).toHaveBeenCalledExactlyOnceWith(nonce);
});

test("a closed-tab connect resumes its original workspace attachment only after the user checks it", async () => {
  const api = personalApi();
  api.readGatewayOperation.mockImplementation(async (_context, nonce) =>
    safeOperation(nonce),
  );
  const addToWorkspace = vi.fn(async () => ({
    status: "ok" as const,
    value: { status: "attached" as const, bindingId: "org-binding" },
  }));
  const props = {
    managementScope: "personal" as const,
    api,
    workspaceId: "workspace-current",
    addToWorkspace,
    bootstrap: { context, page: { status: "ok" as const, value: page } },
  };
  const view = render(<AccountGatewayControls {...props} />);
  await startEnrollment();
  await waitFor(() => expect(api.beginGatewayOAuth).toHaveBeenCalledTimes(1));
  const nonce = api.beginGatewayOAuth.mock.calls[0]![1].nonce;
  view.unmount();
  sessionStorage.clear();
  api.readGatewayOperation.mockClear();
  api.readGatewayOperation.mockResolvedValue({
    status: "ok",
    value: { nonce, state: "applied", cleanup: "unresolved" },
  });
  render(<AccountGatewayControls {...props} />);
  expect(api.readGatewayOperation).not.toHaveBeenCalled();
  expect(addToWorkspace).not.toHaveBeenCalled();
  expect(
    await screen.findByText(/If confirmed, it can be added to this workspace/),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Check sign-in status" }));
  await waitFor(() =>
    expect(addToWorkspace).toHaveBeenCalledExactlyOnceWith(nonce),
  );
  expect(api.beginGatewayOAuth).toHaveBeenCalledTimes(1);
  assertNoCapability();
});

test("recovering a connect from a different workspace never attaches it here", async () => {
  saveSignInRecovery("personal:workspace-user", {
    nonce: savedNonce,
    startedAt: Date.now(),
    workspaceId: "workspace-original",
  });
  const api = personalApi();
  api.readGatewayOperation.mockResolvedValue({
    status: "ok",
    value: { nonce: savedNonce, state: "applied", cleanup: "unresolved" },
  });
  const addToWorkspace = vi.fn();
  render(
    <AccountGatewayControls
      managementScope="personal"
      api={api}
      workspaceId="workspace-other"
      addToWorkspace={addToWorkspace}
      bootstrap={{ context, page: { status: "ok", value: page } }}
    />,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Check sign-in status" }),
  );
  await waitFor(() =>
    expect(api.readGatewayOperation).toHaveBeenCalledWith(context, savedNonce),
  );
  expect(addToWorkspace).not.toHaveBeenCalled();
});

test("an explicitly recovered old unknown status survives a reload", async () => {
  saveSignInRecovery("workspace-user", {
    nonce: savedNonce,
    startedAt: Date.now() - 11 * 60_000,
    connectionId: "codex-connection",
  });
  vi.mocked(readGatewayOperation).mockResolvedValue({
    status: "ok",
    value: { nonce: savedNonce, state: "unknown", cleanup: "unresolved" },
  });
  const view = await mount();
  fireEvent.click(
    await screen.findByRole("button", { name: "Check sign-in status" }),
  );
  expect(await screen.findByText("Not confirmed yet")).toBeTruthy();
  view.unmount();
  await mount();
  expect(await screen.findByText("Not confirmed yet")).toBeTruthy();
  expect(JSON.parse(sessionStorage.getItem(storageKey)!)).toContain(savedNonce);
  expect(beginGatewayOAuth).not.toHaveBeenCalled();
});

test("an old recovered unknown status is retained in another view of the same tab", async () => {
  saveSignInRecovery("workspace-user", {
    nonce: savedNonce,
    startedAt: Date.now() - 11 * 60_000,
    connectionId: "codex-connection",
  });
  vi.mocked(readGatewayOperation).mockResolvedValue({
    status: "ok",
    value: { nonce: savedNonce, state: "unknown", cleanup: "unresolved" },
  });
  const bootstrap = { context, page: { status: "ok" as const, value: page } };
  const first = render(<AccountGatewayControls bootstrap={bootstrap} />);
  const second = render(<AccountGatewayControls bootstrap={bootstrap} />);
  fireEvent.click(
    await within(first.container).findByRole("button", {
      name: "Check sign-in status",
    }),
  );
  expect(
    await within(second.container).findByText("Not confirmed yet"),
  ).toBeTruthy();
  expect(JSON.parse(sessionStorage.getItem(storageKey)!)).toContain(savedNonce);
  expect(beginGatewayOAuth).not.toHaveBeenCalled();
});

test("remount reauthorizes cached inventory before enabling pagination or exposing old limits", async () => {
  const client = new QueryClient();
  clients.add(client);
  const limits: NonNullable<AccountView["limits"]> = {
    status: "snapshot",
    fetchedAt: "2026-10-22T10:00:00.000Z",
    displayToken: "remount-limits",
    refreshAvailable: false,
    scope: "subscription",
    windows: [
      {
        label: "5h",
        durationSeconds: 18000,
        usedPercent: 25,
        remainingPercent: 75,
        progressPercent: 25,
        observedAt: "2026-10-22T10:00:00.000Z",
        resetAt: null,
        stale: false,
        reason: null,
      },
    ],
  };
  const old = {
    ...row("active"),
    connectionId: "removed-owner-account",
    limits,
  };
  const authorized = { ...old, connectionId: "authorized-account" };
  client.setQueryData(["gateway-accounts", "workspace-user", "page", null], {
    pages: [
      {
        status: "ok",
        value: { ...page, accounts: [old], nextCursor: "old-page-2" },
      },
    ],
    pageParams: [null],
  });
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const cancel = client.cancelQueries.bind(client);
  vi.spyOn(client, "cancelQueries").mockImplementation((filters, options) =>
    filters?.queryKey?.[0] === "gateway-accounts"
      ? pending
      : cancel(filters, options),
  );
  render(
    <AccountGatewayControls
      queryClient={client}
      bootstrap={{
        context,
        page: {
          status: "ok",
          value: {
            ...page,
            accounts: [authorized],
            nextCursor: "authorized-page-2",
          },
        },
      }}
      renderAccounts={(accounts) =>
        accounts.map((account) => (
          <BootstrapLimitsRow key={account.connectionId} account={account} />
        ))
      }
    />,
  );
  expect(screen.queryByRole("progressbar")).toBeNull();
  expect(
    screen.getByText("Limits unavailable while connection changes"),
  ).toBeTruthy();
  const more = screen.getByRole("button", {
    name: "Load more connection details",
  });
  expect((more as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(more);
  expect(listGatewayAccounts).not.toHaveBeenCalled();
  await act(async () => {
    finish();
    await pending;
  });
  await screen.findByRole("progressbar");
  await waitFor(() => expect((more as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(more);
  await waitFor(() =>
    expect(listGatewayAccounts).toHaveBeenCalledWith(
      context,
      "authorized-page-2",
    ),
  );
});

test.each(["refresh_token", "oauth_auth_json"] as const)(
  "Codex %s uses a one-off import without entering query caches or OAuth completion",
  async (method) => {
    const secret =
      method === "refresh_token"
        ? "synthetic-import-refresh-token"
        : '{"tokens":{"refresh_token":"synthetic-import-auth-json"}}';
    page = {
      ...page,
      accounts: [],
      profiles: [
        {
          id: oauthProfileId,
          label: "Codex",
          authKind: "oauth",
          canReconnect: true,
          protocol: "openai-responses",
          models: ["codex"],
          oauthMethods: ["browser"],
          connection: {
            provider: "openai",
            planLabel: "Codex subscription",
            regionLabel: "Global",
            completionInputKind: "callback_url",
            limitsContract: "account-limits/v2",
            modelSettings: [],
            methods: [
              { kind: "browser", create: true, reconnect: false },
              {
                kind: "credential_import",
                method,
                maxBytes: 65536,
                create: true,
                reconnect: true,
              },
            ],
          },
        },
      ],
    };
    vi.mocked(submitGatewayApiKey).mockImplementation(
      async (_context, intent) => safeOperation(intent.nonce),
    );
    await mount();
    const dialog = await openConnectionDialog();
    fireEvent.click(
      within(dialog).getByRole("combobox", { name: "Sign-in method" }),
    );
    const option = await screen.findByRole("option", {
      name:
        method === "refresh_token"
          ? "Import Refresh token"
          : "Import Codex auth.json",
    });
    fireEvent.mouseMove(option);
    fireEvent.click(option);
    const field = within(dialog).getByLabelText(
      method === "refresh_token" ? "Refresh token" : "Codex auth.json",
    );
    const submit = within(dialog).getByRole("button", {
      name:
        method === "refresh_token"
          ? "Import Refresh token"
          : "Import Codex auth.json",
    });
    // Below the character limit, but above the UTF-8 byte limit.
    fireEvent.input(field, { target: { value: "é".repeat(32769) } });
    fireEvent.click(submit);
    const validation = within(dialog).getByRole("alert");
    expect(validation.textContent).toBe(
      "Enter valid text of 64 KiB or smaller.",
    );
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(field.getAttribute("aria-describedby")).toBe(validation.id);
    const file = within(dialog).queryByLabelText("Or choose an auth.json file");
    if (method === "oauth_auth_json") {
      expect(file?.getAttribute("aria-invalid")).toBe("true");
      expect(file?.getAttribute("aria-describedby")).toBe(validation.id);
    }
    expect(submitGatewayApiKey).not.toHaveBeenCalled();
    expect(beginGatewayOAuth).not.toHaveBeenCalled();
    fireEvent.input(field, { target: { value: secret } });
    expect(within(dialog).queryByRole("alert")).toBeNull();
    expect(field.hasAttribute("aria-invalid")).toBe(false);
    expect(field.hasAttribute("aria-describedby")).toBe(false);
    if (file) {
      expect(file.hasAttribute("aria-invalid")).toBe(false);
      expect(file.hasAttribute("aria-describedby")).toBe(false);
    }
    fireEvent.click(
      within(dialog).getByRole("button", {
        name:
          method === "refresh_token"
            ? "Import Refresh token"
            : "Import Codex auth.json",
      }),
    );
    await waitFor(() => expect(submitGatewayApiKey).toHaveBeenCalledTimes(1));
    expect(vi.mocked(submitGatewayApiKey).mock.calls[0]).toEqual([
      context,
      expect.objectContaining({
        kind: "connect",
        profileId: oauthProfileId,
        credentialImportMethod: method,
      }),
      secret,
    ]);
    expect(beginGatewayOAuth).not.toHaveBeenCalled();
    expect(completeGatewayOAuth).not.toHaveBeenCalled();
    expect(
      screen.queryByLabelText(/Authorization result|Callback URL/),
    ).toBeNull();
    expect(document.body.innerHTML).not.toContain(secret);
    expect(
      [
        ...cacheSnapshots,
        ...[...clients].map(caches),
        JSON.stringify(storageWrites.mock.calls),
      ].join("\n"),
    ).not.toContain(secret);
  },
);
