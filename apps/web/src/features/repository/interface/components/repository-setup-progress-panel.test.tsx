// @vitest-environment jsdom
import { Profiler, useEffect, useState } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import type { ProviderSecretSetupGuidance } from "@reviewrouter/features-provider-setup";
import type { ProviderAuthMode } from "@reviewrouter/features-review-providers";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ProviderSetupDialog } from "../../../provider-setup/server";
import { checkProviderRepositorySecretClientAction } from "../../../provider-setup/adapters/actions/provider-secret-check-actions";
import { RepositorySetupProgressPanel } from "./repository-setup-progress-panel";
import {
  DashboardActionForm,
  type DashboardActionFormAction,
} from "../../../dashboard-mutations/ui";
import {
  RepositorySetupActionButton,
  RepositorySetupMergedButton,
} from "./repository-setup-action-button";
import {
  providerSetupConfirmedEvent,
  providerSetupDialogClosed,
  providerSetupDialogOpened,
  refreshAfterSetupEvent,
  resetProviderSetupDialogStateForTests,
  setupPullRequestMergedEvent,
} from "../../application/repository-setup-optimistic-events";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
const setupActions = {
  createSetupPullRequest: vi.fn<DashboardActionFormAction>(),
  confirmSetupPullRequestMerged: vi.fn<DashboardActionFormAction>(),
};

vi.mock("next/navigation", () => ({ useRouter: () => router }));

vi.mock("sonner", () => ({
  toast: {
    custom: vi.fn(),
    dismiss: vi.fn(),
  },
}));

vi.mock(
  "../../../provider-setup/adapters/actions/provider-secret-check-actions",
  () => ({
    checkProviderRepositorySecretClientAction: vi.fn(async () => ({
      status: "missing",
    })),
  }),
);

vi.mock(
  "../../../provider-setup/adapters/actions/provider-setup-actions",
  () => ({
    inheritWorkspaceDefaultProviderAction: vi.fn(),
    saveProviderSetupAction: vi.fn(),
  }),
);
vi.mock(
  "../../../provider-setup/adapters/actions/provider-profile-actions",
  () => ({}),
);

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  cleanup();
  resetProviderSetupDialogStateForTests();
});

describe("RepositorySetupProgressPanel", () => {
  it("resets deferred refresh state without flushing work from a previous test", async () => {
    providerSetupDialogOpened();
    providerSetupDialogClosed();
    refreshAfterSetupEvent(router);
    resetProviderSetupDialogStateForTests();

    providerSetupDialogOpened();
    refreshAfterSetupEvent(router);
    await act(async () => {});
    expect(router.refresh).toHaveBeenCalledTimes(1);

    providerSetupDialogClosed();
    expect(router.refresh).toHaveBeenCalledTimes(2);
  });

  it("refreshes the latest router once after the final provider dialog closes", async () => {
    const firstRouter = { refresh: vi.fn() };
    const latestRouter = { refresh: vi.fn() };
    providerSetupDialogOpened();
    providerSetupDialogOpened();
    refreshAfterSetupEvent(firstRouter);
    refreshAfterSetupEvent(latestRouter);

    providerSetupDialogClosed();
    expect(firstRouter.refresh).not.toHaveBeenCalled();
    expect(latestRouter.refresh).not.toHaveBeenCalled();

    providerSetupDialogClosed();
    expect(firstRouter.refresh).not.toHaveBeenCalled();
    expect(latestRouter.refresh).toHaveBeenCalledTimes(1);
    await act(async () => {});
    expect(latestRouter.refresh).toHaveBeenCalledTimes(1);
  });

  it("flushes a deferred refresh after the current refresh microtask", async () => {
    const pendingRouter = { refresh: vi.fn() };
    refreshAfterSetupEvent(router);
    providerSetupDialogOpened();
    refreshAfterSetupEvent(pendingRouter);
    providerSetupDialogClosed();

    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(pendingRouter.refresh).not.toHaveBeenCalled();
    await act(async () => {});
    expect(pendingRouter.refresh).toHaveBeenCalledTimes(1);
  });

  it("verifies a merged Gateway setup on the merge step with one button", () => {
    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="acme/repo"
        selected
        archived={false}
        initialSetupStatus="configured"
        initialSetupPullRequestUrl={null}
        workflowCurrent={false}
        runtimeCompatibility="unknown"
        mutationsEnabled
        initialStep="merge_setup_pr"
        expectedProviderAuthModes={["codex_account_gateway"]}
      />,
    );
    expect(screen.getByText("2 of 4 - verify setup")).toBeTruthy();
    expect(
      screen.getByText("Merged. Verify the workflow to start reviews."),
    ).toBeTruthy();
    expect(
      screen.getAllByRole("button", { name: "Verify setup" }),
    ).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "I merged it" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Create setup PR/ }),
    ).toBeNull();
  });

  it("explains a paused Gateway authorization on the first step", () => {
    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded
        gatewayAuthorizationBlocked
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="acme/repo"
        selected
        archived={false}
        initialSetupStatus="configured"
        initialSetupPullRequestUrl={null}
        workflowCurrent={false}
        runtimeCompatibility="unknown"
        mutationsEnabled
        initialStep="setup_pr"
        expectedProviderAuthModes={["codex_account_gateway"]}
        gatewayReviewV2Readiness={{
          status: "paused",
          authorityVersion: 1,
          recoveryReference: "docs/operations/review-action-v2-cutover.md",
        }}
      />,
    );
    expect(
      screen.getByText(
        "Review authorization is paused. Complete its recovery before reviews can run.",
      ),
    ).toBeTruthy();
  });

  it("waits for a provider before a setup PR can be created", () => {
    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        providerRequired
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="acme/repo"
        selected
        archived={false}
        initialSetupStatus="not_configured"
        initialSetupPullRequestUrl={null}
        workflowCurrent={false}
        mutationsEnabled
        initialStep="setup_pr"
      />,
    );
    const button = screen.getByRole("button", {
      name: "Create setup PR",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.title).toBe("Choose a provider above first.");
    expect(screen.getByText("Choose a provider above first.")).toBeTruthy();
  });

  it("uses the provider picker as the next action for an installed workflow without a provider", () => {
    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        providerRequired
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="acme/repo"
        selected
        archived={false}
        initialSetupStatus="configured"
        initialSetupPullRequestUrl={null}
        workflowCurrent
        mutationsEnabled
        initialStep="provider"
        providerLine={<button type="button">Choose provider</button>}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Choose provider" }),
    ).toBeTruthy();
    expect(screen.getByText("Choose a provider above first.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Enable review" })).toBeNull();
    expect(
      screen.queryByText("Add the credential the provider needs."),
    ).toBeNull();
  });

  it("keeps a committed setup PR actionable when its activity record is unavailable", async () => {
    window.history.replaceState(
      null,
      "",
      "/dashboard?setupOutcome=committed&recoveryError=old&workflowPath=old",
    );
    vi.mocked(setupActions.createSetupPullRequest).mockResolvedValueOnce({
      params: {
        error: "workflow_provisioning_audit_unavailable",
        setupOutcome: "committed",
        pr: "https://github.com/acme/repo/pull/7",
      },
    });
    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="acme/repo"
        selected
        archived={false}
        initialSetupStatus="not_started"
        initialSetupPullRequestUrl={null}
        workflowCurrent={false}
        mutationsEnabled
        initialStep="setup_pr"
      />,
    );
    await act(async () => {
      screen
        .getByRole("button", { name: "Create setup PR" })
        .closest("form")!
        .requestSubmit();
    });
    await waitFor(() =>
      expect(setupActions.createSetupPullRequest).toHaveBeenCalledOnce(),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Create setup PR" }),
      ).toBeNull(),
    );
    expect(
      screen.getByRole("link", { name: /Open setup PR/ }).getAttribute("href"),
    ).toBe("https://github.com/acme/repo/pull/7");
    await waitFor(() => expect(toast.custom).toHaveBeenCalled());
    const renderer = vi.mocked(toast.custom).mock.calls.at(-1)![0];
    const notification = render(<>{renderer("committed-setup-toast")}</>);
    expect(notification.getByText("Setup PR saved")).toBeTruthy();
    expect(
      notification.getByText(/activity record could not be completed/),
    ).toBeTruthy();
    expect(router.refresh).toHaveBeenCalled();
    expect(window.location.search).not.toMatch(
      /setupOutcome|recoveryError|workflowPath/,
    );
  });

  it("opens the existing update PR and verifies it without creating another PR", async () => {
    vi.mocked(setupActions.confirmSetupPullRequestMerged).mockResolvedValueOnce(
      {
        params: { error: "dashboard_auth_misconfigured" },
      },
    );
    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="acme/repo"
        selected
        archived={false}
        initialSetupStatus="setup_pr_open"
        initialSetupPullRequestUrl="https://github.com/acme/repo/pull/2"
        workflowCurrent={false}
        runtimeCompatibility="update_required"
        mutationsEnabled
        initialStep="merge_setup_pr"
      />,
    );
    expect(
      screen.getByRole("link", { name: /Open update PR/ }).getAttribute("href"),
    ).toBe("https://github.com/acme/repo/pull/2");
    expect(
      screen.queryByRole("button", { name: "Create update PR" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Verify setup" }));
    await waitFor(() =>
      expect(setupActions.confirmSetupPullRequestMerged).toHaveBeenCalledOnce(),
    );
    expect(setupActions.createSetupPullRequest).not.toHaveBeenCalled();
    await waitFor(() => expect(toast.custom).toHaveBeenCalled());
    const renderer = vi.mocked(toast.custom).mock.calls.at(-1)![0];
    const notification = render(<>{renderer("update-pr-error-toast")}</>);
    expect(
      notification
        .getByRole("link", { name: "Contact support" })
        .getAttribute("href"),
    ).toBe("/support");
    expect(screen.queryByText("4 of 4 - complete")).toBeNull();
  });

  it("offers support from the actual refresh error toast without suggesting a futile reconnect", async () => {
    const action = vi.fn(async () => ({
      params: { error: "dashboard_auth_misconfigured" },
    }));
    render(
      <DashboardActionForm
        action={action}
        fallbackParams={{ error: "dashboard_action_failed" }}
      >
        <button type="submit">Refresh access</button>
      </DashboardActionForm>,
    );
    await act(async () => {
      screen
        .getByRole("button", { name: "Refresh access" })
        .closest("form")!
        .requestSubmit();
    });
    await waitFor(() => expect(toast.custom).toHaveBeenCalled());
    const renderer = vi.mocked(toast.custom).mock.calls.at(-1)![0];
    const notification = render(<>{renderer("repository-access-toast")}</>);
    expect(
      notification
        .getByRole("link", { name: "Contact support" })
        .getAttribute("href"),
    ).toBe("/support");
    expect(
      notification.queryByText(/reconnect|encryption|oauth|REVIEW_ROUTER/i),
    ).toBeNull();
    expect(action).toHaveBeenCalledOnce();
  });

  it("explains both credential-preserving update PRs without requesting a new login", async () => {
    vi.mocked(setupActions.createSetupPullRequest).mockResolvedValueOnce({
      params: { notice: "runtime_migration_running" },
    });
    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="acme/repo"
        selected
        archived={false}
        initialSetupStatus="configured"
        initialSetupPullRequestUrl={null}
        workflowCurrent={false}
        runtimeCompatibility="update_required"
        mutationsEnabled
        initialStep="setup_pr"
        expectedProviderAuthModes={["codex_subscription_oauth_rotating"]}
        providerSetupBeforeWorkflow
        enableReviewAction={
          <button type="button">Reconnect credentials</button>
        }
      />,
    );
    expect(screen.getByText(/This update uses two setup PRs/)).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Reconnect credentials" }),
    ).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    screen
      .getByRole("button", { name: "Create update PR" })
      .closest("form")!
      .requestSubmit();
    await waitFor(() =>
      expect(setupActions.createSetupPullRequest).toHaveBeenCalledOnce(),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Create update PR" }),
      ).toBeTruthy(),
    );
    expect(screen.queryByText("4 of 4 - complete")).toBeNull();
    expect(screen.getByText("1 of 4 - workflow update needed")).toBeTruthy();
  });
  it.each(["create", "verify"] as const)(
    "keeps the %s action disabled while its server request is pending",
    async (operation) => {
      let finish!: (value: { params: Record<string, string> }) => void;
      const pending = new Promise<{ params: Record<string, string> }>(
        (resolve) => {
          finish = resolve;
        },
      );
      const action =
        operation === "create"
          ? setupActions.createSetupPullRequest
          : setupActions.confirmSetupPullRequestMerged;
      vi.mocked(action).mockReturnValueOnce(pending);
      const common = {
        action,
        workspaceId: "workspace_1",
        repositoryId: "repo_1",
        selected: true,
        archived: false,
        mutationsEnabled: true,
        onComplete: vi.fn(),
      };
      render(
        operation === "create" ? (
          <RepositorySetupActionButton
            {...common}
            setupStatus="configured"
            workflowCurrent={false}
            workflowRefresh
          />
        ) : (
          <RepositorySetupMergedButton {...common} label="Verify setup" />
        ),
      );
      const label =
        operation === "create" ? "Create update PR" : "Verify setup";
      const button = screen.getByRole("button", {
        name: label,
      }) as HTMLButtonElement;
      await act(async () => {
        button.closest("form")!.requestSubmit();
      });
      await waitFor(() => expect(action).toHaveBeenCalledOnce());
      expect(button.disabled).toBe(true);
      expect(button.getAttribute("aria-busy")).toBe("true");
      expect(button.textContent).toContain(
        operation === "create" ? "Creating update PR..." : "Checking...",
      );
      await act(async () => {
        finish({ params: { notice: "runtime_migration_running" } });
      });
      await waitFor(() => expect(button.disabled).toBe(false));
      expect(button.getAttribute("aria-busy")).toBe("false");
      expect(screen.getByRole("button", { name: label })).toBeTruthy();
    },
  );
  it.each([
    ["unknown", "Verify setup"],
    ["update_required", "Create update PR"],
  ] as const)(
    "uses the existing %s setup action without allowing an optimistic Ready state",
    (runtimeCompatibility, label) => {
      render(
        <RepositorySetupProgressPanel
          actions={setupActions}
          workspaceId="workspace_1"
          repositoryId="repo_1"
          repositoryFullName="acme/repo"
          selected
          archived={false}
          initialSetupStatus="configured"
          initialSetupPullRequestUrl={null}
          workflowCurrent={false}
          runtimeCompatibility={runtimeCompatibility}
          mutationsEnabled
          initialStep="setup_pr"
          verificationNeeded={runtimeCompatibility === "unknown"}
          expectedProviderAuthModes={["openrouter_api_key"]}
        />,
      );
      expect(screen.getByRole("button", { name: label })).toBeTruthy();
      if (runtimeCompatibility === "update_required") {
        expect(
          screen.getByRole("status", {
            name: "",
          }).textContent,
        ).toContain("installed review workflow needs an update");
      }
      if (runtimeCompatibility === "unknown") {
        expect(screen.getByText("1 of 4 - verification needed")).toBeTruthy();
        expect(
          screen.getByText("Check the review workflow installed on GitHub."),
        ).toBeTruthy();
        expect(screen.queryByText("Create setup PR")).toBeNull();
      } else {
        expect(screen.getByText("Update review workflow")).toBeTruthy();
        expect(
          screen.getByText("1 of 4 - workflow update needed"),
        ).toBeTruthy();
      }
      fireEvent(
        window,
        setupPullRequestMergedEvent({ repositoryId: "repo_1" }),
      );
      fireEvent(
        window,
        providerSetupConfirmedEvent({
          repositoryId: "repo_1",
          repositoryFullName: "acme/repo",
          authMode: "openrouter_api_key",
        }),
      );
      expect(screen.queryByText("4 of 4 - complete")).toBeNull();
      expect(screen.getByRole("button", { name: label })).toBeTruthy();
    },
  );
  it.each([
    ["openrouter_api_key", "setup_pr", "1 of 4 - setup PR needed"],
    ["openrouter_api_key", "merge_setup_pr", "2 of 4 - merge setup PR"],
    ["claude_code_oauth", "setup_pr", "1 of 4 - setup PR needed"],
    ["claude_code_oauth", "merge_setup_pr", "2 of 4 - merge setup PR"],
  ] as const)(
    "preserves the workflow and its next action when %s is confirmed at %s",
    (authMode, step, progress) => {
      const view = () => (
        <RepositorySetupProgressPanel
          actions={setupActions}
          verificationNeeded={false}
          workspaceId="workspace_1"
          repositoryId="repo_1"
          repositoryFullName="777genius/example"
          selected
          archived={false}
          initialSetupStatus={
            step === "setup_pr" ? "needs_attention" : "setup_pr_open"
          }
          initialSetupPullRequestUrl="https://github.com/777genius/example/pull/1"
          initialSetupIssue={step === "setup_pr" ? "setup_pr_closed" : null}
          workflowCurrent={false}
          mutationsEnabled
          initialStep={step}
          expectedProviderAuthModes={[authMode]}
        />
      );
      const confirmed = () =>
        providerSetupConfirmedEvent({
          repositoryId: "repo_1",
          repositoryFullName: "777genius/example",
          authMode,
        });
      const expectWorkflowPending = () => {
        expect(screen.getByText(progress)).toBeTruthy();
        expect(screen.queryByText("4 of 4 - complete")).toBeNull();
        if (step === "setup_pr") {
          expect(screen.getByText("Recover setup PR")).toBeTruthy();
          expect(
            screen.getByText("Previous setup PR was closed. Recreate it."),
          ).toBeTruthy();
          expect(
            screen.getByRole("button", { name: /Recreate setup PR/i }),
          ).toBeTruthy();
        } else {
          expect(
            screen.getByRole("link", { name: /Open setup PR/i }),
          ).toBeTruthy();
        }
      };
      const rendered = render(view());

      fireEvent(window, confirmed());
      expect(router.refresh).toHaveBeenCalledTimes(1);
      expectWorkflowPending();
      rendered.rerender(view());
      expectWorkflowPending();

      act(() => {
        window.dispatchEvent(
          setupPullRequestMergedEvent({ repositoryId: "repo_1" }),
        );
        window.dispatchEvent(confirmed());
      });
      expect(screen.getByText("4 of 4 - complete")).toBeTruthy();
      expect(screen.queryByText("Recover setup PR")).toBeNull();
    },
  );

  it("refreshes once for confirmations of several repositories sent together", async () => {
    const panel = (repositoryId: string) => (
      <RepositorySetupProgressPanel
        actions={setupActions}
        key={repositoryId}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId={repositoryId}
        repositoryFullName={`777genius/${repositoryId}`}
        selected
        archived={false}
        initialSetupStatus="configured"
        initialSetupPullRequestUrl={null}
        workflowCurrent
        mutationsEnabled
        initialStep="provider"
        expectedProviderAuthModes={["openrouter_api_key"]}
      />
    );
    render(<>{["repo_1", "repo_2"].map(panel)}</>);
    const confirm = (repositoryId: string) =>
      window.dispatchEvent(
        providerSetupConfirmedEvent({
          repositoryId,
          repositoryFullName: `777genius/${repositoryId}`,
          authMode: "openrouter_api_key",
        }),
      );

    // A second refresh in the same run makes Next reload the whole page.
    act(() => {
      confirm("repo_1");
      confirm("repo_2");
    });
    expect(router.refresh).toHaveBeenCalledTimes(1);
    await act(async () => {});
    act(() => {
      confirm("repo_2");
    });
    expect(router.refresh).toHaveBeenCalledTimes(2);
  });

  it("does not offer an update for a verified and compatible Gateway workflow", () => {
    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="777genius/example"
        selected
        archived={false}
        initialSetupStatus="configured"
        initialSetupPullRequestUrl={null}
        workflowCurrent
        mutationsEnabled
        runtimeCompatibility="compatible"
        initialStep="ready"
        expectedProviderAuthModes={["codex_account_gateway"]}
        gatewayReviewV2Readiness={{
          status: "ready",
          outcome: "restored",
          scmRepositoryIdentityId: "scm_repo_1",
          authorityVersion: 1,
          authorityEpoch: "1",
          actionCommitSha: "a".repeat(40),
        }}
      />,
    );

    expect(screen.getByText("4 of 4 - complete")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Create update PR" }),
    ).toBeNull();
    expect(screen.queryByText("Update review workflow")).toBeNull();
  });

  it("shows actual Gateway draining state despite cached complete progress", () => {
    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="777genius/example"
        selected
        archived={false}
        initialSetupStatus="configured"
        initialSetupPullRequestUrl={null}
        workflowCurrent
        mutationsEnabled
        initialStep="ready"
        expectedProviderAuthModes={["codex_account_gateway"]}
        gatewayReviewV2Readiness={{
          status: "draining",
          authorityVersion: 2,
          drainNotBefore: "2026-10-13T01:28:31.829Z",
          recoveryReference: "docs/operations/review-action-v2-cutover.md",
        }}
      />,
    );
    expect(screen.getByText("3 of 4 - enable review")).toBeTruthy();
    expect(screen.queryByText("4 of 4 - complete")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain(
      "2026-10-13T01:28:31.829Z",
    );
    fireEvent(
      window,
      providerSetupConfirmedEvent({
        repositoryId: "repo_1",
        repositoryFullName: "777genius/example",
        authMode: "codex_account_gateway",
      }),
    );
    expect(screen.queryByText("4 of 4 - complete")).toBeNull();
  });
  it("exposes rotating preparation before the first setup PR", () => {
    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="777genius/example"
        selected
        archived={false}
        initialSetupStatus="not_configured"
        initialSetupPullRequestUrl={null}
        workflowCurrent={false}
        mutationsEnabled
        initialStep="setup_pr"
        providerSetupBeforeWorkflow
        enableReviewAction={<button type="button">Connect Codex</button>}
      />,
    );

    expect(screen.getByText("1 of 4 - connect Codex")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Connect Codex" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Create setup PR/i }),
    ).toBeTruthy();
    expect(
      screen.getByText("Connect Codex, then create and merge the setup PR."),
    ).toBeTruthy();
  });

  it("keeps generic provider setup locked until after merge", () => {
    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="777genius/example"
        selected
        archived={false}
        initialSetupStatus="not_configured"
        initialSetupPullRequestUrl={null}
        workflowCurrent={false}
        mutationsEnabled
        initialStep="setup_pr"
        enableReviewAction={<button type="button">Connect provider</button>}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Connect provider" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Enable review" }),
    ).toHaveProperty("disabled", true);
  });

  it("hides the AI suggested replies option on gateway setup actions", () => {
    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="777genius/example"
        selected
        archived={false}
        initialSetupStatus="not_configured"
        initialSetupPullRequestUrl={null}
        workflowCurrent={false}
        mutationsEnabled
        initialStep="setup_pr"
        expectedProviderAuthModes={["codex_account_gateway"]}
      />,
    );

    expect(
      screen.getByRole("button", { name: /Create setup PR/i }),
    ).toBeTruthy();
    expect(screen.queryByText("Enable AI suggested replies")).toBeNull();
  });

  it("removes the AI discussion option from legacy setup actions", () => {
    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="777genius/example"
        selected
        archived={false}
        initialSetupStatus="not_configured"
        initialSetupPullRequestUrl={null}
        workflowCurrent={false}
        mutationsEnabled
        initialStep="setup_pr"
        expectedProviderAuthModes={["codex_subscription_oauth_rotating"]}
      />,
    );

    expect(screen.queryByText("Enable AI suggested replies")).toBeNull();
  });

  // Regression: step 3 opened the old "Connect model credentials" dialog.
  it("opens the unified provider dialog for this repository from step 3 and keeps it open as progress advances", async () => {
    const fetch = vi.fn(async (url: string) =>
      url.startsWith("/api/dashboard/provider-setup?")
        ? ({
            ok: true,
            json: async () => providerSetupViewFixture(),
          } as Response)
        : providerSetupResponse({
            params: {
              notice: "provider_setup_confirmed",
              workspace: "workspace_1",
              section: "repositories",
              repository: "777genius/example",
            },
          }),
    );
    vi.stubGlobal("fetch", fetch);

    render(
      <QueryClientProvider client={new QueryClient()}>
        <RepositorySetupProgressPanel
          actions={setupActions}
          verificationNeeded={false}
          workspaceId="workspace_1"
          repositoryId="repo_1"
          repositoryFullName="777genius/example"
          selected
          archived={false}
          initialSetupStatus="configured"
          initialSetupPullRequestUrl={null}
          workflowCurrent
          mutationsEnabled
          initialStep="provider"
          expectedProviderAuthModes={["claude_code_oauth"]}
          enableReviewAction={
            <ProviderSetupDialog
              workspaceId="workspace_1"
              target={{
                kind: "repository",
                repository: {
                  id: "repo_1",
                  fullName: "777genius/example",
                  visibility: "public",
                  canManageCredentials: true,
                  effective: {
                    authMode: "claude_code_oauth",
                    credentialKind: "user_ci_secret",
                  },
                  secretGuidance: {
                    claude_code_oauth: guidance("CLAUDE_CODE_OAUTH_TOKEN"),
                    mimo_token_plan_api_key: guidance(
                      "MIMO_TOKEN_PLAN_API_KEY",
                    ),
                  },
                  organizationLogin: null,
                  organizationSecretPolicy: null,
                  rotatingEnabled: false,
                },
              }}
              initialStep="credentials"
              triggerLabel="Add secret"
              mutationsEnabled
              modelOptions={[]}
              gatewayAccounts={undefined}
              agentProfileOptions={[]}
            />
          }
        />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Add secret" }));
    // The dialog is fixed to this repository and opens on its credential.
    expect(screen.getByText("Provider for 777genius/example")).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "2. Add secret" })
        .getAttribute("aria-current"),
    ).toBe("step");
    expect(screen.queryByText(/Connect model credentials/)).toBeNull();
    await screen.findByText(
      "CLAUDE_CODE_OAUTH_TOKEN is not set for this repository yet.",
    );
    // The token has now been stored on GitHub: the successful confirmation
    // and its subsequent metadata read must describe the same availability.
    vi.mocked(checkProviderRepositorySecretClientAction).mockResolvedValueOnce({
      status: "available_repository",
    });
    fireEvent.click(screen.getByRole("button", { name: "Check GitHub setup" }));

    expect(
      await screen.findByText(
        "CLAUDE_CODE_OAUTH_TOKEN is set for 777genius/example.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("4 of 4 - complete")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Close provider setup" }),
    ).toBeTruthy();
    // Keep the optimistic progress update, but do not refresh the dashboard
    // underneath the credential dialog before the user closes it.
    expect(router.refresh).not.toHaveBeenCalled();
    expect(checkProviderRepositorySecretClientAction).toHaveBeenCalledTimes(2);

    fireEvent.click(
      screen.getByRole("button", { name: "Close provider setup" }),
    );
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
  });

  it("keeps the provider dialog mounted when provider confirmation advances progress", async () => {
    let actionUnmounts = 0;

    function StatefulEnableReviewAction(): React.ReactElement {
      const [open, setOpen] = useState(false);
      useEffect(() => {
        return () => {
          actionUnmounts += 1;
        };
      }, []);

      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Enable review
          </button>
          {open ? <div>Provider dialog still open</div> : null}
        </>
      );
    }

    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="777genius/example"
        selected
        archived={false}
        initialSetupStatus="configured"
        initialSetupPullRequestUrl={null}
        workflowCurrent
        mutationsEnabled
        initialStep="provider"
        enableReviewAction={<StatefulEnableReviewAction />}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Enable review" }));
    expect(screen.getByText("Provider dialog still open")).toBeTruthy();

    window.dispatchEvent(
      providerSetupConfirmedEvent({
        repositoryId: "repo_1",
        repositoryFullName: "777genius/example",
      }),
    );

    await waitFor(() => {
      expect(screen.getByText("4 of 4 - complete")).toBeTruthy();
    });
    expect(screen.getByText("Provider dialog still open")).toBeTruthy();
    expect(actionUnmounts).toBe(0);
  });

  it("allows Codex setup to refresh its merged workflow", async () => {
    vi.mocked(setupActions.createSetupPullRequest).mockResolvedValueOnce({
      params: {
        notice: "setup_pr_ready",
        repository: "777genius/example",
        pr: "https://github.com/777genius/example/pull/2",
      },
    });

    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="777genius/example"
        selected
        archived={false}
        initialSetupStatus="configured"
        initialSetupPullRequestUrl={null}
        workflowCurrent
        mutationsEnabled
        initialStep="provider"
        enableReviewAction={<button type="button">Set up provider</button>}
        providerSetupBeforeWorkflow
      />,
    );

    const updateForm = screen
      .getByRole("button", { name: "Create update PR" })
      .closest("form");
    expect(updateForm).toBeTruthy();
    updateForm!.requestSubmit();

    expect(await screen.findByText("2 of 4 - merge setup PR")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Open setup PR/i })).toBeTruthy();
  });

  it("does not advance progress for a provider setup outside the effective config", () => {
    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="777genius/example"
        selected
        archived={false}
        initialSetupStatus="configured"
        initialSetupPullRequestUrl={null}
        workflowCurrent
        mutationsEnabled
        initialStep="provider"
        expectedProviderAuthModes={["codex_subscription_oauth_rotating"]}
        enableReviewAction={<button type="button">Enable review</button>}
      />,
    );

    window.dispatchEvent(
      providerSetupConfirmedEvent({
        repositoryId: "repo_1",
        repositoryFullName: "777genius/example",
        providerKind: "openrouter",
        authMode: "openrouter_api_key",
      }),
    );

    expect(screen.getByText("3 of 4 - enable review")).toBeTruthy();
  });

  it("does not advance multi-auth progress after a single provider confirmation", () => {
    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="777genius/example"
        selected
        archived={false}
        initialSetupStatus="configured"
        initialSetupPullRequestUrl={null}
        workflowCurrent
        mutationsEnabled
        initialStep="provider"
        expectedProviderAuthModes={["openrouter_api_key", "claude_code_oauth"]}
        enableReviewAction={<button type="button">Enable review</button>}
      />,
    );

    window.dispatchEvent(
      providerSetupConfirmedEvent({
        repositoryId: "repo_1",
        repositoryFullName: "777genius/example",
        providerKind: "openrouter",
        authMode: "openrouter_api_key",
      }),
    );

    expect(screen.getByText("3 of 4 - enable review")).toBeTruthy();
  });

  it("advances multi-auth progress after all expected providers are confirmed", async () => {
    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="777genius/example"
        selected
        archived={false}
        initialSetupStatus="configured"
        initialSetupPullRequestUrl={null}
        workflowCurrent
        mutationsEnabled
        initialStep="provider"
        expectedProviderAuthModes={["openrouter_api_key", "claude_code_oauth"]}
        enableReviewAction={<button type="button">Enable review</button>}
      />,
    );

    window.dispatchEvent(
      providerSetupConfirmedEvent({
        repositoryId: "repo_1",
        repositoryFullName: "777genius/example",
        providerKind: "openrouter",
        authMode: "openrouter_api_key",
      }),
    );
    expect(screen.getByText("3 of 4 - enable review")).toBeTruthy();

    window.dispatchEvent(
      providerSetupConfirmedEvent({
        repositoryId: "repo_1",
        repositoryFullName: "777genius/example",
        providerKind: "claude",
        authMode: "claude_code_oauth",
      }),
    );

    await waitFor(() => {
      expect(screen.getByText("4 of 4 - complete")).toBeTruthy();
    });
  });

  it("resets completed progress only when the expected provider set changes", () => {
    const committedReadyStates: boolean[] = [];
    const view = (authModes: readonly ProviderAuthMode[]) => (
      <Profiler
        id="repository-setup-progress"
        onRender={() => {
          committedReadyStates.push(
            screen.queryByText("4 of 4 - complete") !== null,
          );
        }}
      >
        <RepositorySetupProgressPanel
          actions={setupActions}
          verificationNeeded={false}
          workspaceId="workspace_1"
          repositoryId="repo_1"
          repositoryFullName="777genius/example"
          selected
          archived={false}
          initialSetupStatus="configured"
          initialSetupPullRequestUrl={null}
          initialSetupIssue={null}
          workflowCurrent
          mutationsEnabled
          initialStep="provider"
          expectedProviderAuthModes={authModes}
          enableReviewAction={<button type="button">Enable review</button>}
        />
      </Profiler>
    );
    const confirm = (authMode: ProviderAuthMode) =>
      fireEvent(
        window,
        providerSetupConfirmedEvent({
          repositoryId: "repo_1",
          repositoryFullName: "777genius/example",
          authMode,
        }),
      );
    const expectPending = () => {
      expect(screen.getByText("3 of 4 - enable review")).toBeTruthy();
      expect(screen.queryByText("4 of 4 - complete")).toBeNull();
    };
    const rendered = render(
      view(["codex_subscription_oauth_rotating", "claude_code_oauth"]),
    );

    confirm("codex_subscription_oauth_rotating");
    expectPending();
    // Fresh arrays, order, and duplicates preserve partial confirmation.
    rendered.rerender(
      view(["codex_subscription_oauth_rotating", "claude_code_oauth"]),
    );
    rendered.rerender(
      view([
        "claude_code_oauth",
        "codex_subscription_oauth_rotating",
        "claude_code_oauth",
      ]),
    );
    confirm("claude_code_oauth");
    expect(screen.getByText("4 of 4 - complete")).toBeTruthy();

    // All authoritative progress props stay the same when providers change.
    committedReadyStates.length = 0;
    rendered.rerender(
      view(["codex_subscription_oauth_rotating", "openrouter_api_key"]),
    );
    // The first commit must be pending, before passive reset effects run.
    expect(committedReadyStates[0]).toBe(false);
    expectPending();
    confirm("claude_code_oauth");
    expectPending();
    confirm("openrouter_api_key");
    // The previous setup's Codex confirmation must not complete the new setup.
    expectPending();
    rendered.rerender(
      view(["openrouter_api_key", "codex_subscription_oauth_rotating"]),
    );
    confirm("codex_subscription_oauth_rotating");
    expect(screen.getByText("4 of 4 - complete")).toBeTruthy();
  });

  it("keeps the provider action available for rows that are already complete", () => {
    let actionMounts = 0;

    function MountedAction(): React.ReactElement {
      useEffect(() => {
        actionMounts += 1;
      }, []);

      return <button type="button">Enable review</button>;
    }

    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="777genius/example"
        selected
        archived={false}
        initialSetupStatus="configured"
        initialSetupPullRequestUrl={null}
        workflowCurrent
        mutationsEnabled
        initialStep="ready"
        enableReviewAction={<MountedAction />}
      />,
    );

    expect(screen.getByRole("button", { name: "Enable review" })).toBeTruthy();
    expect(actionMounts).toBe(1);
  });

  it("advances to provider setup when merge confirmation is detected in the background", async () => {
    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="777genius/example"
        selected
        archived={false}
        initialSetupStatus="setup_pr_open"
        initialSetupPullRequestUrl="https://github.com/777genius/example/pull/1"
        workflowCurrent={false}
        mutationsEnabled
        initialStep="merge_setup_pr"
        enableReviewAction={<button type="button">Enable review</button>}
      />,
    );

    window.dispatchEvent(
      setupPullRequestMergedEvent({ repositoryId: "repo_1" }),
    );

    await waitFor(() => {
      expect(screen.getByText("3 of 4 - enable review")).toBeTruthy();
    });
    expect(screen.getByRole("button", { name: "Enable review" })).toBeTruthy();
  });

  it("shows a recovery action when the saved setup PR was closed", () => {
    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="777genius/example"
        selected
        archived={false}
        initialSetupStatus="needs_attention"
        initialSetupPullRequestUrl="https://github.com/777genius/example/pull/1"
        initialSetupIssue="setup_pr_closed"
        workflowCurrent={false}
        mutationsEnabled
        initialStep="setup_pr"
        enableReviewAction={<button type="button">Enable review</button>}
      />,
    );

    expect(screen.getByText("Recover setup PR")).toBeTruthy();
    expect(
      screen.getByText("Previous setup PR was closed. Recreate it."),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Recreate setup PR/i }),
    ).toBeTruthy();
  });

  it("explains a provisioning failure that is not a setup PR recovery issue", () => {
    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="777genius/example"
        selected
        archived={false}
        initialSetupStatus="needs_attention"
        initialSetupPullRequestUrl={null}
        initialSetupIssue="workflow_delete_untrusted"
        workflowCurrent
        mutationsEnabled
        initialStep="setup_pr"
        enableReviewAction={<button type="button">Enable review</button>}
      />,
    );

    expect(screen.getByText(/belongs to another active mode/i)).toBeTruthy();
    expect(screen.queryByText("Recover setup PR")).toBeNull();
  });

  it("does not repeat a stale provisioning reason once the setup step advanced", () => {
    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="777genius/example"
        selected
        archived={false}
        initialSetupStatus="setup_pr_open"
        initialSetupPullRequestUrl="https://github.com/777genius/example/pull/2"
        initialSetupIssue="workflow_delete_untrusted"
        workflowCurrent
        mutationsEnabled
        initialStep="merge_setup_pr"
        enableReviewAction={<button type="button">Enable review</button>}
      />,
    );

    expect(screen.queryByText(/belongs to another active mode/i)).toBeNull();
  });

  it("turns a deleted setup branch merge check into a recovery step", async () => {
    vi.mocked(setupActions.confirmSetupPullRequestMerged).mockResolvedValueOnce(
      {
        params: {
          error: "setup_pr_branch_deleted",
          workspace: "workspace_1",
          section: "repositories",
        },
      },
    );

    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="777genius/example"
        selected
        archived={false}
        initialSetupStatus="setup_pr_open"
        initialSetupPullRequestUrl="https://github.com/777genius/example/pull/1"
        workflowCurrent={false}
        mutationsEnabled
        initialStep="merge_setup_pr"
        enableReviewAction={<button type="button">Enable review</button>}
      />,
    );

    const mergeForm = screen
      .getByRole("button", { name: "I merged it" })
      .closest("form");
    expect(mergeForm).toBeTruthy();

    mergeForm!.requestSubmit();

    expect(
      await screen.findByText("Setup PR branch was deleted. Recreate it."),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Recreate setup PR/i }),
    ).toBeTruthy();
  });

  it("turns a merged setup PR with foreign workflow bytes into a recovery step", async () => {
    vi.mocked(setupActions.confirmSetupPullRequestMerged).mockResolvedValueOnce(
      {
        params: {
          error: "setup_pr_workflow_mismatch",
          workspace: "workspace_1",
          section: "repositories",
        },
      },
    );

    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="777genius/example"
        selected
        archived={false}
        initialSetupStatus="setup_pr_open"
        initialSetupPullRequestUrl="https://github.com/777genius/example/pull/1"
        workflowCurrent={false}
        mutationsEnabled
        initialStep="merge_setup_pr"
        enableReviewAction={<button type="button">Enable review</button>}
      />,
    );

    const mergeForm = screen
      .getByRole("button", { name: "I merged it" })
      .closest("form");
    expect(mergeForm).toBeTruthy();

    mergeForm!.requestSubmit();

    expect(
      await screen.findByText(
        "Merged setup PR does not contain the expected workflow. Recreate it and merge without edits.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Recreate setup PR/i }),
    ).toBeTruthy();
  });

  it("shows a specific GitHub permission error for setup actions", async () => {
    vi.mocked(setupActions.confirmSetupPullRequestMerged).mockResolvedValueOnce(
      {
        params: {
          error: "github_operation_forbidden",
          workspace: "workspace_1",
          section: "repositories",
        },
      },
    );

    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="777genius/example"
        selected
        archived={false}
        initialSetupStatus="setup_pr_open"
        initialSetupPullRequestUrl="https://github.com/777genius/example/pull/1"
        workflowCurrent={false}
        mutationsEnabled
        initialStep="merge_setup_pr"
        enableReviewAction={<button type="button">Enable review</button>}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "I merged it" }));

    await waitFor(() => {
      expect(toast.custom).toHaveBeenCalled();
    });

    await waitFor(() => {
      expect(
        hasCustomToastMessage(
          /GitHub refused the setup PR update/i,
          "The dashboard action could not be completed.",
        ),
      ).toBe(true);
    });
  });

  it("shows Codex reconnect guidance for legacy setup PR actions", async () => {
    vi.mocked(setupActions.createSetupPullRequest).mockResolvedValueOnce({
      params: {
        error: "codex_legacy_auth_requires_reconnect",
        workspace: "workspace_1",
        section: "repositories",
      },
    });

    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="777genius/example"
        selected
        archived={false}
        initialSetupStatus="not_configured"
        initialSetupPullRequestUrl={null}
        workflowCurrent={false}
        mutationsEnabled
        initialStep="setup_pr"
        enableReviewAction={<button type="button">Enable review</button>}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Create setup PR/i }));

    await waitFor(() => {
      expect(
        hasCustomToastMessage(
          /Reconnect Codex with the rotating setup command/i,
          "The dashboard action could not be completed.",
        ),
      ).toBe(true);
    });
  });

  it("shows stale dashboard guidance when a server action id changed after deploy", async () => {
    vi.mocked(setupActions.confirmSetupPullRequestMerged).mockRejectedValueOnce(
      new Error("Failed to find Server Action"),
    );

    render(
      <RepositorySetupProgressPanel
        actions={setupActions}
        verificationNeeded={false}
        workspaceId="workspace_1"
        repositoryId="repo_1"
        repositoryFullName="777genius/example"
        selected
        archived={false}
        initialSetupStatus="setup_pr_open"
        initialSetupPullRequestUrl="https://github.com/777genius/example/pull/1"
        workflowCurrent={false}
        mutationsEnabled
        initialStep="merge_setup_pr"
        enableReviewAction={<button type="button">Enable review</button>}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "I merged it" }));

    await waitFor(() => {
      expect(
        hasCustomToastMessage(
          /dashboard was updated while this page was open/i,
          "inspect server logs",
        ),
      ).toBe(true);
    });
  });
});

function hasCustomToastMessage(expected: RegExp, forbidden: string): boolean {
  type ToastRenderer = Parameters<typeof toast.custom>[0];
  const renderers = vi
    .mocked(toast.custom)
    .mock.calls.map((call) => call[0])
    .filter(
      (renderer): renderer is ToastRenderer => typeof renderer === "function",
    );

  return renderers.some((renderer, index) => {
    const rendered = render(<>{renderer(`setup-action-toast-${index}`)}</>);
    const matched =
      rendered.queryByText(expected) !== null &&
      rendered.queryByText(forbidden) === null;
    rendered.unmount();
    return matched;
  });
}

function guidance(secretName: string): ProviderSecretSetupGuidance {
  return {
    provider:
      secretName === "MIMO_TOKEN_PLAN_API_KEY"
        ? "mimo_token_plan_api_key"
        : secretName === "CLAUDE_CODE_OAUTH_TOKEN"
          ? "claude_code_oauth"
          : "openrouter_api_key",
    recommendedScope: "repository",
    commands: [
      {
        scope: "repository",
        title: "Repository secret",
        description: `Stores ${secretName} directly in this repository.`,
        command: `gh secret set ${secretName} --repo 777genius/example`,
        storesSecretIn: "github_repository_secret",
        targetLabel: "777genius/example repository secret",
        secretNames: [secretName],
        selectedRepositories: ["777genius/example"],
        validatesBeforeWrite: false,
        failureRecovery: "Retry the command.",
        sendsSecretToReviewRouter: false,
      },
    ],
    warnings: [],
  };
}

function providerSetupResponse(body: {
  readonly params: Record<string, string>;
}): Response {
  return {
    ok: true,
    json: async () => body,
  } as Response;
}

function providerSetupViewFixture() {
  return {
    workspaceId: "workspace_1",
    target: "repositories",
    repositories: [
      {
        id: "repo_1",
        fullName: "777genius/example",
        source: "repository",
        selection: {
          profileId: "profile_claude",
          agenticContext: true,
          fastMode: false,
          requiredHealthy: true,
        },
        useDefault: { allowed: true },
      },
    ],
    defaultSelection: null,
    profiles: [
      {
        id: "profile_claude",
        label: "Claude Code",
        model: "opus",
        authMode: "claude_code_oauth",
        credentialKind: "user_ci_secret",
        gatewayBindingId: null,
        isDefault: false,
        decision: { allowed: true },
        refusedRepositoryCount: 0,
      },
    ],
    sources: [],
    viewerIsAdmin: true,
  };
}
