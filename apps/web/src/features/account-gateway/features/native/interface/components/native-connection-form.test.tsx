// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { AccountProfileView } from "../../../../../provider-catalog/public";
import { AccountActionsMenu } from "../../../lifecycle/ui";
import { NativeConnectionForm } from "./native-connection-form";

afterEach(cleanup);

const profile: AccountProfileView = {
  id: "openai-codex-oauth-responses-v1",
  label: "Codex",
  protocol: "openai-responses",
  models: [],
  authKind: "oauth",
  canReconnect: true,
  connection: {
    provider: "openai",
    planLabel: "ChatGPT subscription",
    regionLabel: "Global",
    completionInputKind: "none",
    limitsContract: "none",
    modelSettings: [],
    nativeMethods: [
      {
        methodId: "refresh_token",
        revision: 1,
        configurationGeneration: "native-test-generation",
        label: "Import Refresh token",
        create: true,
        reconnect: true,
        allowedCredentialPolicies: ["subscription_session"],
        requirements: [
          "owner_scoped_custody/v1",
          "effect_fence/v1",
          "native_dispatch/v1",
        ],
        interaction: {
          kind: "credential_form",
          inputFields: [
            {
              fieldId: "refresh_token",
              label: "Refresh token",
              required: true,
              maxBytes: 65_536,
              kind: "secret",
            },
          ],
        },
        availability: "enabled",
      },
    ],
  },
};

test(
  "opens the native reconnect dialog from an account actions menu",
  async () => {
    const begin = vi.fn().mockResolvedValue(undefined);
    render(
      <AccountActionsMenu label="Browser Codex refresh_token">
        <NativeConnectionForm
          profile={profile}
          account={{
            connectionId: "connection-1",
            gatewayRevision: 1,
            mirrorRevision: 1,
            label: "Browser Codex refresh_token",
          }}
          disabled={false}
          begin={begin}
        />
      </AccountActionsMenu>,
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Actions for Browser Codex refresh_token",
      }),
    );
    const reconnectAction = await screen.findByRole("menuitem", {
      name: "Reconnect",
      exact: true,
    });
    expect(reconnectAction.getAttribute("aria-haspopup")).toBe("dialog");
    fireEvent.click(reconnectAction);

    const dialog = await screen.findByRole("dialog", {
      name: "Reconnect Codex",
    });
    expect(dialog.textContent).toContain("Browser Codex refresh_token");
    expect(
      dialog.querySelector('input[name="refresh_token"]'),
    ).not.toBeNull();
    expect(begin).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "Close connection form" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  },
);
