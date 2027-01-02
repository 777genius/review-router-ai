// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardOnboardingProgress } from "./dashboard-onboarding-progress";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));
import { buildOnboardingSnapshot } from "../../application/onboarding-view-model";

vi.mock("embla-carousel-react", () => ({
  default: () => [
    () => undefined,
    {
      on: vi.fn(),
      off: vi.fn(),
      selectedScrollSnap: () => 3,
      scrollTo: vi.fn(),
    },
  ],
}));

function snapshot(withTracked = false) {
  return buildOnboardingSnapshot({
    workspaceId: "workspace-1",
    workspaceKey: "acme",
    generatedAt: 1,
    repositoryCount: 2,
    readyProviderRepositoryCount: 1,
    readyRepositoryCount: 1,
    hasPublishedReview: false,
    blockedRepositoryCount: 0,
    repositoryTarget: { id: "repo-1", fullName: "acme/shop", provider: "github" },
    providerOptions: [
      {
        repositoryId: "repo-1",
        kind: "gateway",
        ready: true,
        summary: "Ready for this repository",
      },
    ],
    readyRepositories: [
      { id: "repo-1", fullName: "acme/shop", provider: "github" },
    ],
    trackedTestPullRequest: withTracked
      ? {
          number: 42,
          url: "https://github.com/acme/shop/pull/42",
          repositoryId: "repo-1",
          repositoryFullName: "acme/shop",
          provider: "github",
          reviewStatus: "waiting",
        }
      : null,
    capabilities: {
      canManageAccounts: true,
      canManageProviders: true,
      canCreateTestPullRequest: true,
      canOpenRepository: true,
    },
    errors: [],
  });
}

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <DashboardOnboardingProgress
        workspaceId="workspace-1"
        workspaceKey="acme"
      />
    </QueryClientProvider>,
  );
}

const storage = new Map<string, string>();

beforeEach(() => {
  storage.clear();
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
      clear: () => storage.clear(),
    },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("DashboardOnboardingProgress", () => {
  it("renders the stepper and lets the user dismiss the checklist", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(snapshot()), { status: 200 }),
      ),
    );
    renderPanel();
    expect(await screen.findByText("3 / 4 complete")).toBeTruthy();
    expect(screen.getByRole("button", { name: /First review/ })).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss getting started checklist" }),
    );
    await waitFor(() =>
      expect(screen.queryByText("Get your first review running")).toBeNull(),
    );
  });

  it("confirms, creates a test pull request, and remembers only its pointer", async () => {
    let created = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).startsWith("/api/dashboard/onboarding/status")) {
        return new Response(JSON.stringify(snapshot(created)), { status: 200 });
      }
      if (init?.method === "POST") {
        created = true;
        return new Response(
          JSON.stringify({
            ok: true,
            repositoryId: "repo-1",
            repositoryFullName: "acme/shop",
            provider: "github",
            number: 42,
            url: "https://github.com/acme/shop/pull/42",
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPanel();
    fireEvent.click(
      await screen.findByRole("button", { name: "Create test pull request" }),
    );
    expect(
      screen.getByText(/A real pull request or merge request will be opened/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Create pull request" }));
    expect(
      await screen.findByRole("link", { name: /acme\/shop #42/ }),
    ).toBeTruthy();
    await waitFor(() => {
      const pointer = window.localStorage.getItem(
        "reviewrouter:onboarding:test-pr:workspace-1",
      );
      expect(pointer).toContain('"number":42');
      expect(pointer).not.toContain("url");
    });
  });
});
