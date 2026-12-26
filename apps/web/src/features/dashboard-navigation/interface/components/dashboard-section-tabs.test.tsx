// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DASHBOARD_NAV_SECTIONS,
  dashboardSectionHref,
  dashboardSectionMeta,
} from "../../application/dashboard-section";
import {
  DashboardSectionCompactNav,
  DashboardSectionTabs,
  ProvidersHubNav,
} from "./dashboard-section-tabs";

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

afterEach(() => {
  cleanup();
  router.push.mockClear();
});

describe("DashboardSectionTabs", () => {
  it("offers one Providers area and Review settings with icons for every nav item", () => {
    const items = DASHBOARD_NAV_SECTIONS.map((section) => ({
      section,
      label: dashboardSectionMeta[section].title,
      description: dashboardSectionMeta[section].navDescription,
      href: dashboardSectionHref(section, "acme"),
    }));

    render(<DashboardSectionTabs items={items} selectedSection="providers" />);

    expect(DASHBOARD_NAV_SECTIONS.at(-1)).toBe("memory");
    expect(dashboardSectionMeta.memory.navDescription).toMatch(
      /approved review knowledge/i,
    );
    expect(dashboardSectionMeta.memory.description).toMatch(/approved rules/i);
    expect(
      screen.getByRole("tab", {
        name: /^Memory\s*Approved review knowledge$/i,
      }),
    ).toBeTruthy();
    const providersLink = screen.getByRole("tab", {
      name: /ProvidersConnections and models/i,
    });
    expect(providersLink.getAttribute("href")).toBe(
      "/dashboard?section=providers&workspace=acme",
    );
    expect(providersLink.getAttribute("aria-current")).toBe("page");
    expect(providersLink.className).toContain("border-cyan-200");
    expect(screen.queryByRole("tab", { name: /Accounts/i })).toBeNull();
    expect(
      screen.getByRole("tab", {
        name: /^Review settingsReview behavior and gates$/i,
      }),
    ).toBeTruthy();

    for (const section of items) {
      expect(
        document.querySelector(`[data-section-icon="${section.section}"]`),
      ).toBeTruthy();
      expect(screen.getByText(section.label)).toBeTruthy();
    }
  });

  it("navigates from the compact dropdown to the same section links", async () => {
    const items = DASHBOARD_NAV_SECTIONS.map((section) => ({
      section,
      label: dashboardSectionMeta[section].title,
      description: dashboardSectionMeta[section].navDescription,
      href: dashboardSectionHref(section, "acme"),
    }));

    render(
      <DashboardSectionCompactNav items={items} selectedSection="providers" />,
    );

    const trigger = screen.getByRole("combobox", {
      name: "Dashboard sections",
    });
    expect(trigger.textContent).toContain("Providers");
    expect(
      trigger.querySelector('[data-section-icon="providers"]'),
    ).toBeTruthy();
    fireEvent.click(trigger);
    const options = await screen.findAllByRole("option");
    expect(options).toHaveLength(items.length);
    for (const [index, item] of items.entries()) {
      expect(options[index]?.textContent).toContain(item.label);
      expect(
        options[index]?.querySelector(`[data-section-icon="${item.section}"]`),
      ).toBeTruthy();
    }

    const memory = screen.getByRole("option", { name: /Memory/ });
    fireEvent.mouseMove(memory);
    fireEvent.pointerDown(memory, { pointerType: "mouse" });
    fireEvent.click(memory);
    expect(router.push).toHaveBeenCalledWith(
      "/dashboard?section=memory&workspace=acme",
      { scroll: false },
    );
  });

  it.each(["providers", "setup"] as const)(
    "links both Providers views using their existing routes (%s active)",
    (selectedSection) => {
      render(
        <ProvidersHubNav
          selectedSection={selectedSection}
          providersHref={dashboardSectionHref("providers", "second-workspace")}
          connectionsHref={dashboardSectionHref("setup", "second-workspace")}
        />,
      );
      expect(
        screen.getByRole("navigation", { name: "Providers" }),
      ).toBeTruthy();
      const providers = screen.getByRole("link", { name: "Review providers" });
      const connections = screen.getByRole("link", { name: "Connections" });
      expect(providers.getAttribute("href")).toBe(
        "/dashboard?section=providers&workspace=second-workspace",
      );
      expect(connections.getAttribute("href")).toBe(
        "/dashboard/setup?workspace=second-workspace",
      );
      expect(providers.getAttribute("aria-current")).toBe(
        selectedSection === "providers" ? "page" : null,
      );
      expect(connections.getAttribute("aria-current")).toBe(
        selectedSection === "setup" ? "page" : null,
      );
    },
  );
});
