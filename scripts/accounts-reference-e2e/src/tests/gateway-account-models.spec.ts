import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  chooseSetupOption,
  openNewProvider,
  expectNoHorizontalOverflow,
} from "./provider-setup-support.ts";
import { withDatabase } from "../database.ts";
import { FIXTURES } from "../contracts.ts";
import {
  CODEX_A_MODEL,
  CODEX_A_REFRESHED,
  CODEX_B_MODEL,
  CODEX_SAVED_PROFILE,
} from "../account-models-fixture.ts";
import {
  installLoopbackOnlyNetworkGuard,
  useViewerSession,
} from "./support.ts";

test.skip(
  process.env.ACCOUNTS_REFERENCE_E2E_ACCOUNT_MODELS !== "1",
  "Requires --account-models-fixture.",
);
test.use({ actionTimeout: 60_000, navigationTimeout: 90_000 });

async function fixture(phase?: string) {
  const response = await fetch(
    `${process.env.ACCOUNTS_REFERENCE_E2E_GATEWAY_URL}/__account-models-fixture`,
    phase
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ phase }),
        }
      : {},
  );
  expect(response.ok).toBe(true);
  return (await response.json()) as {
    phase: string;
    reads: { accountRef: string; forceRefresh: boolean }[];
  };
}
async function choose(page: Page, label: string, value: string) {
  if (label === "Provider") {
    await chooseSetupOption(page, label, value);
    return;
  }
  const control = page.getByRole("dialog").getByRole("combobox", {
    name: label === "Account" ? /^Account\b/ : label,
    exact: true,
  });
  // An unavailable saved value filters this editable model input's suggestions.
  if (label === "Model") await control.fill("");
  await expect(async () => {
    if (!(await page.getByRole("listbox").count())) await control.click();
    await expect(
      page.getByRole("option").filter({ hasText: value }),
    ).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 20000 });
  await page.getByRole("option").filter({ hasText: value }).click();
  if (label === "Model") await expect(control).toHaveValue(value);
}
async function profiles() {
  return withDatabase(
    process.env.ACCOUNTS_REFERENCE_E2E_TEST_DATABASE_URL!,
    async (db) => {
      const value = await db.query<{
        id: string;
        model: string;
        label: string;
        gatewayBindingId: string;
      }>(
        `SELECT id,model,label,"gatewayBindingId" FROM "WorkspaceProviderProfile" WHERE "workspaceId"=$1 AND "archivedAt" IS NULL`,
        [FIXTURES.workspaces.orgAlpha],
      );
      return value.rows;
    },
  );
}

async function expectNativeDetails(
  dialog: Locator,
  expected: { email: string; plan: string; subscriptionEnd: string },
) {
  await expect(dialog.getByText(expected.email, { exact: true })).toBeVisible();
  await expect(dialog.getByText(expected.plan, { exact: true })).toBeVisible();
  await expect(
    dialog.getByText(`Subscription ends ${expected.subscriptionEnd}`, {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    dialog.getByText("Credential expires Dec 15, 2026, 1:00 PM UTC", {
      exact: true,
    }),
  ).toBeVisible();
}

test("dynamic Codex account models work in provider edit and add with exact binding refresh and save validation", async ({
  page,
  context,
}, info) => {
  test.setTimeout(240_000);
  const violations: string[] = [];
  await installLoopbackOnlyNetworkGuard(page, violations);
  await useViewerSession(context);
  await fixture("initial");
  const original = (await profiles()).find(
    (profile) => profile.id === CODEX_SAVED_PROFILE,
  );
  expect(original).toBeDefined();
  const savedModel = original!.model;
  await page.goto("/dashboard?section=providers&workspace=rr-e2e-org-alpha");
  const row = page
    .getByText(original!.label, { exact: true })
    .locator("xpath=ancestor::li");
  await row.getByRole("button", { name: "Edit", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const model = dialog.getByRole("combobox", { name: "Model", exact: true });
  // Account and public provider catalogs expose independent status regions.
  const accountCatalogStatus = dialog
    .getByRole("status")
    .filter({ hasText: /^Model list updated/u });
  await expect(model).toHaveValue(savedModel);
  await expect(accountCatalogStatus).toBeVisible();
  await expectNativeDetails(dialog, {
    email: "selected-codex@example.invalid",
    plan: "Plus",
    subscriptionEnd: "2026-12-31",
  });
  await expect(dialog.getByText("workspace-codex@example.invalid")).toHaveCount(
    0,
  );
  await expect(model).toHaveValue(savedModel);
  await choose(page, "Model", CODEX_A_MODEL);
  // The same model is now offered only by account B; A must reject the stale
  // selection at the real server action before changing the profile row.
  await fixture("foreign-only");
  await dialog
    .getByRole("button", { name: "Save changes", exact: true })
    .click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  expect(
    (await profiles()).find((profile) => profile.id === CODEX_SAVED_PROFILE)
      ?.model,
  ).toBe(savedModel);
  const before = await fixture("initial");
  await accountCatalogStatus
    .locator("..")
    .getByRole("button", { name: "Refresh models", exact: true })
    .click();
  await expect(accountCatalogStatus).toBeVisible();
  await expect(model).toHaveValue(CODEX_A_MODEL);
  await choose(page, "Model", CODEX_A_REFRESHED);
  await expectNativeDetails(dialog, {
    email: "selected-codex@example.invalid",
    plan: "Plus",
    subscriptionEnd: "2026-12-31",
  });
  const after = await fixture();
  const forceReads = after.reads
    .slice(before.reads.length)
    .filter((read) => read.forceRefresh);
  expect(forceReads).toEqual([
    { accountRef: FIXTURES.gateway.accounts.viewerPrimary, forceRefresh: true },
  ]);
  expect(
    after.reads.some(
      (read) => read.accountRef === FIXTURES.gateway.accounts.orgAlpha,
    ),
  ).toBe(false);
  const updatedLabel =
    original!.label === "Codex saved" ? "Codex selected" : "Codex saved";
  await dialog
    .getByRole("textbox", { name: "Name", exact: true })
    .fill(updatedLabel);
  await dialog
    .getByRole("button", { name: "Save changes", exact: true })
    .click();
  // Saving rechecks the account's models first; on a busy runner the two
  // server actions together can take longer than the default 10 seconds.
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  expect(
    (await profiles()).find((profile) => profile.id === CODEX_SAVED_PROFILE),
  ).toMatchObject({
    model: CODEX_A_REFRESHED,
    label: updatedLabel,
    gatewayBindingId: FIXTURES.bindings.viewerAlpha,
  });

  await page.getByRole("button", { name: "Add provider", exact: true }).click();
  await expect(dialog).toBeVisible();
  await choose(page, "Provider", "Codex");
  await expect(
    dialog.getByRole("radio", { name: /^ReviewRouter\b/u }),
  ).toBeChecked();
  await choose(page, "Account", FIXTURES.sourceLabels.orgAlpha);
  const useDefault = dialog.getByRole("checkbox", {
    name: /Use as workspace default/,
  });
  if (await useDefault.isChecked()) await useDefault.uncheck();
  await choose(page, "Model", CODEX_B_MODEL);
  await expect(accountCatalogStatus).toBeVisible();
  await expectNativeDetails(dialog, {
    email: "workspace-codex@example.invalid",
    plan: "Team",
    subscriptionEnd: "2027-01-31",
  });
  await expect(dialog.getByText("selected-codex@example.invalid")).toHaveCount(
    0,
  );
  // The account status also refreshes public metadata; a second public
  // catalog line and button would contradict it.
  await expect(
    dialog.getByRole("button", { name: "Refresh models", exact: true }),
  ).toHaveCount(1);
  await expect(
    dialog.getByText("Access to these models has not been checked."),
  ).toHaveCount(0);
  await dialog
    .getByRole("button", { name: "Add provider", exact: true })
    .click();
  const savedResult = dialog.getByRole("region", {
    name: "Provider saved",
    exact: true,
  });
  await expect(
    savedResult.getByRole("heading", { name: "Provider saved", exact: true }),
  ).toBeVisible();
  await savedResult.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await profiles()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        model: CODEX_B_MODEL,
        gatewayBindingId: FIXTURES.bindings.orgAlpha,
      }),
    ]),
  );
  await info.attach("dynamic-account-models", {
    body: await page.screenshot(),
    contentType: "image/png",
  });
  expect(violations).toEqual([]);
});

test("provider settings geometry stays aligned on desktop, mobile and narrow layouts", async ({
  page,
  context,
}, info) => {
  test.setTimeout(240_000);
  const violations: string[] = [];
  await installLoopbackOnlyNetworkGuard(page, violations);
  await useViewerSession(context);
  await fixture("initial");
  const geometry: unknown[] = [];
  await page.goto(
    `/dashboard?section=providers&workspace=${FIXTURES.workspaces.orgAlpha}`,
  );
  for (const theme of ["light", "dark"] as const) {
    await page.evaluate(
      (value) => localStorage.setItem("reviewrouter-theme", value),
      theme,
    );
    await page.setViewportSize({ width: 1440, height: 1000 });
    const dialog = await openNewProvider(page, FIXTURES.workspaces.orgAlpha);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.screenshot({
      path: info.outputPath(`provider-empty-${theme}.png`),
      fullPage: true,
    });
    await choose(page, "Provider", "Codex");
    await expect(
      dialog.getByRole("radio", { name: /^ReviewRouter\b/u }),
    ).toBeChecked();
    await expect(
      dialog.getByRole("combobox", { name: "Model", exact: true }),
    ).toHaveCount(0);
    await choose(page, "Account", FIXTURES.sourceLabels.orgAlpha);
    await dialog
      .getByRole("checkbox", { name: /Use as workspace default/ })
      .check();
    await choose(page, "Model", CODEX_B_MODEL);
    await expectNativeDetails(dialog, {
      email: "workspace-codex@example.invalid",
      plan: "Team",
      subscriptionEnd: "2027-01-31",
    });
    const depth = dialog.getByRole("combobox", {
      name: /^Review depth\b/,
    });
    const engine = dialog.getByRole("combobox", {
      name: "Review engine",
      exact: true,
    });
    await expect(depth).toBeVisible();
    await expect(engine).toBeVisible();
    await expect(depth).toContainText("High");
    await expect(engine).toContainText("Default");
    const depthBounds = await depth.boundingBox();
    const engineBounds = await engine.boundingBox();
    expect(depthBounds).not.toBeNull();
    expect(engineBounds).not.toBeNull();
    expect(Math.abs(depthBounds!.y - engineBounds!.y)).toBeLessThanOrEqual(1);
    expect(
      Math.abs(depthBounds!.height - engineBounds!.height),
    ).toBeLessThanOrEqual(1);
    geometry.push({
      theme,
      viewport: "desktop",
      depth: depthBounds,
      engine: engineBounds,
    });
    await page.screenshot({
      path: info.outputPath(`provider-settings-desktop-${theme}.png`),
      fullPage: true,
    });
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 640, height: 400 },
    ]) {
      await page.setViewportSize(viewport);
      await depth.scrollIntoViewIfNeeded();
      await expectNoHorizontalOverflow(page);
      const bounds = await dialog.boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.width).toBeLessThanOrEqual(viewport.width);
      geometry.push({ theme, viewport, dialog: bounds });
      await page.screenshot({
        path: info.outputPath(
          `provider-settings-${viewport.width}-${theme}.png`,
        ),
        fullPage: true,
      });
    }
    // The same real controls remain keyboard-operable in the narrow layout.
    await depth.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("listbox")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(depth).toBeFocused();
    await dialog.getByRole("button", { name: "Close provider setup" }).click();
  }
  await info.attach("provider-settings-geometry", {
    body: JSON.stringify(geometry, null, 2),
    contentType: "application/json",
  });
  expect(violations).toEqual([]);
});
