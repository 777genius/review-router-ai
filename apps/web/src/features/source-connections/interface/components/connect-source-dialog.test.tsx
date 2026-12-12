// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@reviewrouter/ui", () => ({
  Button: ({ children, ...props }: React.ComponentProps<"button">) => (
    <button {...props}>{children}</button>
  ),
  DialogBackdrop: ({ children }: { readonly children?: React.ReactNode }) => (
    <div>{children}</div>
  ),
  DialogClose: ({ children, ...props }: React.ComponentProps<"button">) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
  DialogDescription: ({ children }: { readonly children: React.ReactNode }) => (
    <p>{children}</p>
  ),
  DialogPopup: ({ children }: { readonly children: React.ReactNode }) => (
    <div role="dialog" aria-label="Add repositories from GitHub or GitLab">
      {children}
    </div>
  ),
  DialogPortal: ({ children }: { readonly children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  DialogRoot: ({ children }: { readonly children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  DialogTitle: ({ children }: { readonly children: React.ReactNode }) => (
    <h2>{children}</h2>
  ),
  DialogTrigger: ({ children }: { readonly children: React.ReactNode }) => (
    <button type="button">{children}</button>
  ),
  LinkButton: ({
    children,
    href,
    ...props
  }: React.ComponentProps<"a"> & { readonly href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
  Badge: ({ children }: { readonly children?: React.ReactNode }) => (
    <span>{children}</span>
  ),
}));

import { ConnectSourceDialog } from "./connect-source-dialog";

beforeEach(() => {
  class MockResizeObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }

  vi.stubGlobal("ResizeObserver", MockResizeObserver);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ConnectSourceDialog", () => {
  it("offers separate GitHub consent and a disabled GitLab beta CTA", () => {
    render(
      <ConnectSourceDialog
        appInstallUrl="https://github.com/apps/reviewrouter/installations/new"
        workspaceId="workspace_1"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Connect source" }));

    const dialog = screen.getByRole("dialog", {
      name: "Add repositories from GitHub or GitLab",
    });
    expect(within(dialog).getByText("GitHub")).toBeTruthy();
    expect(within(dialog).getByText("GitLab")).toBeTruthy();
    expect(
      within(dialog)
        .getByRole("link", { name: "Connect GitHub" })
        .getAttribute("href"),
    ).toBe("/account/repositories");

    const gitLabButton = within(dialog).getByRole("button", {
      name: "Continue with GitLab (In development, unavailable)",
    });
    expect(gitLabButton).toHaveProperty("disabled", true);
    expect(within(dialog).getByText("In development")).toBeTruthy();
    expect(within(dialog).queryByRole("link", { name: /GitLab/i })).toBeNull();
    expect(document.body.innerHTML).not.toContain("/setup/gitlab");
  });

  it("keeps source consent available when the GitHub App installation URL is not configured", () => {
    render(<ConnectSourceDialog appInstallUrl={null} />);

    fireEvent.click(screen.getByRole("button", { name: "Connect source" }));

    const dialog = screen.getByRole("dialog", {
      name: "Add repositories from GitHub or GitLab",
    });
    expect(
      within(dialog)
        .getByRole("link", { name: "Connect GitHub" })
        .getAttribute("href"),
    ).toBe("/account/repositories");
    expect(
      within(dialog).queryByText("GitHub App URL is not configured"),
    ).toBeNull();
    expect(
      within(dialog).getByRole("button", {
        name: "Continue with GitLab (In development, unavailable)",
      }),
    ).toHaveProperty("disabled", true);
    expect(document.body.innerHTML).not.toContain("/setup/gitlab");
  });
});
