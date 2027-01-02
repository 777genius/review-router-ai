// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { AccountRowOperations } from "./account-signin-recovery";
import {
  AccountIconActions,
  AccountMenuItem,
  ChooseForReviewsLink,
} from "../../features/lifecycle/ui";
import { Button } from "@reviewrouter/ui";

afterEach(cleanup);

test("shows an active sign-in, then collapses its receipt without unmounting it", async () => {
  const unmount = vi.fn();
  function Request() {
    useEffect(() => unmount, []);
    return <p>Enter device code ABCD</p>;
  }
  const props = {
    label: "Codex",
    connectionId: "account",
    nonces: ["request"],
    targets: { request: "account" },
    recoveries: [],
    renderOperation: () => <Request />,
    recover: vi.fn(),
  };
  const view = render(
    <AccountRowOperations
      {...props}
      operationStates={{ request: "pending" }}
    />,
  );
  const details = screen.getByLabelText(
    "Connection status for Codex",
  ) as HTMLDetailsElement;
  expect(details.open).toBe(true);
  expect(screen.getByText("Enter device code ABCD")).toBeTruthy();
  view.rerender(
    <AccountRowOperations
      {...props}
      operationStates={{ request: "applied" }}
    />,
  );
  await waitFor(() => expect(details.open).toBe(false));
  expect(unmount).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("View connection request"));
  expect(screen.getByText("Enter device code ABCD")).toBeTruthy();
});

test("an icon action shows its tooltip on keyboard focus", async () => {
  render(
    <AccountIconActions>
      <AccountMenuItem iconAction={{ kind: "rename", label: "Rename" }}>
        <Button>Different copy</Button>
      </AccountMenuItem>
    </AccountIconActions>,
  );
  const button = screen.getByRole("button", { name: "Rename" });
  fireEvent.focus(button);
  expect((await screen.findByRole("tooltip")).textContent).toContain("Rename");
});

test("the compact review link exposes its destination on focus", async () => {
  render(<ChooseForReviewsLink compact workspaceId="workspace" />);
  const link = screen.getByRole("link", { name: "Choose for reviews" });
  expect(link.getAttribute("href")).toContain("providers");
  fireEvent.focus(link);
  expect((await screen.findByRole("tooltip")).textContent).toContain(
    "Choose for reviews",
  );
});
