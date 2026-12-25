// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { RefreshRepositories } from "./refresh-repositories";

const spies = vi.hoisted(() => ({
  sync: vi.fn(
    async (): Promise<{ params: Record<string, string> }> => ({
      params: {},
    }),
  ),
  refresh: vi.fn(),
  toast: vi.fn(() => null),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: spies.refresh }),
}));
vi.mock(
  "../../features/repository/adapters/actions/installation-sync-actions",
  () => ({ requestInstallationSyncClientAction: spies.sync }),
);
vi.mock("../../features/dashboard-mutations/ui", () => ({
  ActionToast: spies.toast,
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("rescans GitHub and rechecks GitLab from one button and reports a refusal", async () => {
  spies.sync.mockResolvedValueOnce({ params: { error: "rate_limited" } });
  const fetchAccess = vi.fn(async () => new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", fetchAccess);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RefreshRepositories
        workspaceId="w"
        actorId="a"
        githubInstallationIds={["200"]}
        gitLab
      />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Refresh repositories" }));
  await vi.waitFor(() => expect(spies.toast).toHaveBeenCalled());

  expect(
    (spies.sync.mock.calls[0] as unknown as [FormData])[0].get(
      "githubInstallationId",
    ),
  ).toBe("200");
  expect(fetchAccess).toHaveBeenCalledWith(
    "/api/connections/gitlab/access",
    expect.objectContaining({ method: "POST" }),
  );
  expect(spies.refresh).toHaveBeenCalledOnce();
  expect(spies.toast.mock.calls.at(-1)).toEqual(
    expect.arrayContaining([expect.objectContaining({ tone: "danger" })]),
  );
});
