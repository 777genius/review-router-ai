// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardOnboardingProgress } from "./dashboard-onboarding-progress";
import { buildOnboardingStatus } from "../../application/onboarding-view-model";

const facts = {
  repositoryCount: 2,
  accountCount: 1,
  providerCount: 1,
  readyRepositoryCount: 1,
  repositoryTarget: { id: "repo-1", fullName: "acme/shop" },
  testPullRequest: null,
  canManageWorkspace: true,
  accountsReadable: true,
  providersReadable: true,
};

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
  it("renders live steps and lets the user dismiss the checklist", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify(buildOnboardingStatus("workspace-1", facts, 1)),
          { status: 200 },
        ),
      ),
    );
    renderPanel();
    expect(await screen.findByText("4 / 5 complete")).toBeTruthy();
    expect(screen.getByText("Create test pull request")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss getting started checklist" }),
    );
    await waitFor(() =>
      expect(screen.queryByText("Get your first review running")).toBeNull(),
    );
  });

  it("creates a test pull request and remembers it for the workspace", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).startsWith("/api/dashboard/onboarding/status")) {
        return new Response(
          JSON.stringify(buildOnboardingStatus("workspace-1", facts, 1)),
          { status: 200 },
        );
      }
      if (init?.method === "POST")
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
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPanel();
    fireEvent.click(
      await screen.findByRole("button", { name: "Create test pull request" }),
    );
    expect(
      await screen.findByRole("link", { name: /acme\/shop #42/ }),
    ).toBeTruthy();
    expect(
      window.localStorage.getItem(
        "reviewrouter:onboarding:test-pr:workspace-1",
      ),
    ).toContain('"number":42');
  });
});
