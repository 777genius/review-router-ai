import { expect, test } from "@playwright/test";
import { chooseSetupOption } from "./provider-setup-support.ts";
import {
  connectionsListRegion,
  expectNetworkViolations,
  installLoopbackOnlyNetworkGuard,
  noSecrets,
  openAccounts,
  sourceRow,
  useViewerSession,
} from "./support.ts";

test.skip(
  process.env.ACCOUNTS_REFERENCE_E2E_SUBSCRIPTIONS !== "1",
  "Controlled subscription fixture only; no live provider access.",
);

test("subscription connections: closed tab sign-in restores the original request", async ({
  page,
  context,
  request,
}) => {
  test.setTimeout(120_000);
  const violations: string[] = [];
  const gateway = process.env.ACCOUNTS_REFERENCE_E2E_GATEWAY_URL!;
  const stats = async () =>
    (await request.get(`${gateway}/__subscription-fixture`)).json();
  const before = await stats();
  await useViewerSession(context);
  await installLoopbackOnlyNetworkGuard(page, violations);
  await context.route("https://auth.x.ai/oauth2/authorize?*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<code>synthetic-browser-grok-code</code>",
    }),
  );
  await openAccounts(page, "rr-e2e-personal-viewer");
  await connectionsListRegion(page)
    .getByRole("button", { name: "Connect account", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Connect a provider" });
  await chooseSetupOption(page, "Provider", "Grok", "combobox");
  await dialog.getByLabel("Connection name").fill("Recovered Grok");
  const popup = page.waitForEvent("popup");
  await dialog
    .getByRole("button", { name: "Connect Grok", exact: true })
    .click();
  const authorization = await popup;
  await expect(authorization.locator("code")).toHaveText(
    "synthetic-browser-grok-code",
  );
  await authorization.close();
  await noSecrets(page, ["synthetic-browser-grok-code"]);
  await page.close();

  const reopened = await context.newPage();
  await installLoopbackOnlyNetworkGuard(reopened, violations);
  await openAccounts(reopened, "rr-e2e-personal-viewer");
  await reopened.getByRole("button", { name: "Check sign-in status" }).click();
  await reopened.getByRole("button", { name: "Resume authorization" }).click();
  const completion = reopened.getByRole("dialog", {
    name: "Complete authorization",
  });
  await completion
    .getByLabel("Authorization code", { exact: true })
    .fill("synthetic-browser-grok-code");
  await completion
    .getByRole("button", { name: "Complete authorization" })
    .click();
  await expect(sourceRow(reopened, "Recovered Grok")).toBeVisible();
  await noSecrets(reopened, ["synthetic-browser-grok-code"]);
  const after = await stats();
  expect(after.begins - before.begins).toBe(1);
  expect(after.completes - before.completes).toBe(1);
  await sourceRow(reopened, "Recovered Grok")
    .getByRole("button", { name: "Actions for Recovered Grok" })
    .click();
  await reopened.getByRole("menuitem", { name: "Remove connection…" }).click();
  await reopened
    .getByRole("dialog")
    .getByRole("button", { name: "Remove connection permanently" })
    .click();
  await expect
    .poll(async () => (await stats()).deletes - before.deletes)
    .toBe(1);
  await expectNetworkViolations(violations);
});
