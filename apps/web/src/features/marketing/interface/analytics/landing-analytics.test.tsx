// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LandingAnalytics } from "./landing-analytics";

const route = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname }));

const calls = () => (window.dataLayer ?? []) as IArguments[];

describe("landing analytics", () => {
  beforeEach(() => {
    route.pathname = "/";
    vi.stubGlobal("location", {
      hostname: "reviewrouter.org",
      search: "?token=private",
    });
    delete window.gtag;
    delete window.dataLayer;
    delete window["ga-disable-G-1C098WPQR3"];
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    });
  });
  afterEach(() => {
    cleanup();
    document
      .querySelectorAll('script[src*="googletagmanager"]')
      .forEach((node) => node.remove());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("loads on a public page without a banner and sends only supported events", () => {
    localStorage.setItem("reviewrouter-analytics-consent", "rejected");
    render(
      <>
        <LandingAnalytics />
        <span data-analytics-cta="install_github_app">
          <button>Install</button>
        </span>
        <span data-analytics-cta="connect_gitlab">
          <button>Connect</button>
        </span>
        <span data-analytics-cta="other">
          <button>Other</button>
        </span>
      </>,
    );
    expect(
      document.querySelector('script[src*="G-1C098WPQR3"]'),
    ).not.toBeNull();
    expect(screen.queryByText("Allow analytics")).toBeNull();
    expect(screen.queryByText("Analytics settings")).toBeNull();
    expect(Array.from(calls()[0] ?? [])).toEqual([
      "consent",
      "default",
      {
        analytics_storage: "granted",
        ad_storage: "denied",
        ad_user_data: "denied",
        ad_personalization: "denied",
      },
    ]);
    expect(Array.from(calls()[1] ?? [])).toEqual([
      "set",
      { page_location: "https://reviewrouter.org/", page_referrer: "" },
    ]);
    expect(calls()[2]?.[0]).toBe("js");
    fireEvent.click(screen.getByText("Install"));
    fireEvent.click(screen.getByText("Connect"));
    fireEvent.click(screen.getByText("Other"));
    expect(calls().filter((call) => call[1] === "page_view")).toHaveLength(1);
    expect(
      calls().filter((call) => call[1] === "install_github_app"),
    ).toHaveLength(1);
    expect(calls().filter((call) => call[1] === "connect_gitlab")).toHaveLength(
      1,
    );
    expect(calls().some((call) => call[1] === "other")).toBe(false);
    expect(JSON.stringify(calls())).not.toContain("?");
    expect(JSON.stringify(calls())).not.toContain("private");
  });

  it("keeps only the origin of the referrer", () => {
    vi.spyOn(document, "referrer", "get").mockReturnValue(
      "https://www.google.com/search?q=private",
    );
    render(<LandingAnalytics />);
    expect(JSON.stringify(calls())).toContain("https://www.google.com/");
    expect(JSON.stringify(calls())).not.toContain("private");
  });

  it("does not load on the dashboard or a non-production hostname", () => {
    route.pathname = "/dashboard";
    const view = render(<LandingAnalytics />);
    expect(
      document.querySelector('script[src*="googletagmanager"]'),
    ).toBeNull();
    expect(window.dataLayer).toBeUndefined();
    route.pathname = "/";
    vi.stubGlobal("location", { hostname: "localhost" });
    view.rerender(<LandingAnalytics />);
    expect(
      document.querySelector('script[src*="googletagmanager"]'),
    ).toBeNull();
    expect(window.dataLayer).toBeUndefined();
  });

  it("disables measurement on dashboard navigation and resumes on returning", () => {
    const view = render(<LandingAnalytics />);
    expect(window["ga-disable-G-1C098WPQR3"]).toBe(false);
    route.pathname = "/dashboard";
    view.rerender(<LandingAnalytics />);
    expect(window["ga-disable-G-1C098WPQR3"]).toBe(true);
    route.pathname = "/";
    view.rerender(<LandingAnalytics />);
    expect(window["ga-disable-G-1C098WPQR3"]).toBe(false);
    expect(calls().filter((call) => call[1] === "page_view")).toHaveLength(2);
    expect(
      document.querySelectorAll('script[src*="G-1C098WPQR3"]'),
    ).toHaveLength(1);
  });
});
