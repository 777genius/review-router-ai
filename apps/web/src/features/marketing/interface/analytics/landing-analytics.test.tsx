// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LandingAnalytics } from "./landing-analytics";

const route = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname }));

describe("landing analytics", () => {
  beforeEach(() => {
    route.pathname = "/";
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    });
    vi.stubGlobal("location", {
      hostname: "reviewrouter.org",
      reload: vi.fn(),
    });
    delete window.gtag;
    delete window.dataLayer;
  });
  afterEach(() => {
    cleanup();
    document
      .querySelectorAll('script[src*="googletagmanager"]')
      .forEach((node) => node.remove());
    vi.unstubAllGlobals();
  });

  it("does not load the tag until consent and sends only fixed page URLs and CTA names", () => {
    render(
      <>
        <LandingAnalytics />
        <span data-analytics-cta="install_github_app">
          <button>Install</button>
        </span>
        <span data-analytics-cta="connect_gitlab">
          <button>Connect</button>
        </span>
      </>,
    );
    expect(
      document.querySelector('script[src*="googletagmanager"]'),
    ).toBeNull();
    fireEvent.click(screen.getByText("Install"));
    expect(window.dataLayer).toBeUndefined();
    fireEvent.click(screen.getByText("Allow analytics"));
    expect(localStorage.getItem("reviewrouter-analytics-consent")).toBe(
      "accepted",
    );
    expect(
      document.querySelector('script[src*="G-1C098WPQR3"]'),
    ).not.toBeNull();
    fireEvent.click(screen.getByText("Install"));
    fireEvent.click(screen.getByText("Connect"));
    const calls = window.dataLayer as IArguments[];
    expect(Object.prototype.toString.call(calls[0])).toBe("[object Arguments]");
    expect(Array.from(calls[0] ?? [])).toEqual([
      "consent",
      "default",
      {
        analytics_storage: "denied",
        ad_storage: "denied",
        ad_user_data: "denied",
        ad_personalization: "denied",
      },
    ]);
    expect(Array.from(calls[1] ?? [])).toEqual([
      "consent",
      "update",
      { analytics_storage: "granted" },
    ]);
    expect(calls.some((call) => call[1] === "install_github_app")).toBe(true);
    expect(calls.some((call) => call[1] === "connect_gitlab")).toBe(true);
    expect(JSON.stringify(calls)).toContain("https://reviewrouter.org/");
    expect(JSON.stringify(calls)).not.toContain("?");
  });

  it("keeps the traffic source origin while stripping the referrer path and query", () => {
    vi.spyOn(document, "referrer", "get").mockReturnValue(
      "https://www.google.com/search?q=private",
    );
    localStorage.setItem("reviewrouter-analytics-consent", "accepted");
    render(<LandingAnalytics />);
    const calls = JSON.stringify(window.dataLayer);
    expect(calls).toContain("https://www.google.com/");
    expect(calls).not.toContain("private");
    vi.restoreAllMocks();
  });

  it("stops analytics after a visitor revokes consent", () => {
    localStorage.setItem("reviewrouter-analytics-consent", "accepted");
    render(<LandingAnalytics />);
    fireEvent.click(screen.getByText("Analytics settings"));
    fireEvent.click(screen.getByText("Decline analytics"));
    expect(localStorage.getItem("reviewrouter-analytics-consent")).toBe(
      "rejected",
    );
    expect(window["ga-disable-G-1C098WPQR3"]).toBe(true);
    expect(location.reload).toHaveBeenCalled();
    delete window["ga-disable-G-1C098WPQR3"];
  });

  it("stops collection when another tab revokes consent", () => {
    localStorage.setItem("reviewrouter-analytics-consent", "accepted");
    render(<LandingAnalytics />);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "reviewrouter-analytics-consent",
        newValue: "rejected",
      }),
    );
    expect(window["ga-disable-G-1C098WPQR3"]).toBe(true);
    expect(location.reload).toHaveBeenCalled();
    delete window["ga-disable-G-1C098WPQR3"];
  });

  it("does not load on the dashboard even if analytics was accepted", () => {
    localStorage.setItem("reviewrouter-analytics-consent", "accepted");
    route.pathname = "/dashboard";
    render(<LandingAnalytics />);
    expect(
      document.querySelector('script[src*="googletagmanager"]'),
    ).toBeNull();
    expect(window.dataLayer).toBeUndefined();
  });

  it("disables measurement in the dashboard and resumes on a public page", () => {
    localStorage.setItem("reviewrouter-analytics-consent", "accepted");
    const view = render(<LandingAnalytics />);
    expect(window["ga-disable-G-1C098WPQR3"]).toBe(false);
    route.pathname = "/dashboard";
    view.rerender(<LandingAnalytics />);
    expect(window["ga-disable-G-1C098WPQR3"]).toBe(true);
    route.pathname = "/";
    view.rerender(<LandingAnalytics />);
    expect(window["ga-disable-G-1C098WPQR3"]).toBe(false);
    const views = (window.dataLayer as IArguments[]).filter(
      (call) => call[1] === "page_view",
    );
    expect(views).toHaveLength(2);
  });

  it("does not load a rejected choice and offers settings to change it", () => {
    localStorage.setItem("reviewrouter-analytics-consent", "rejected");
    render(<LandingAnalytics />);
    expect(
      document.querySelector('script[src*="googletagmanager"]'),
    ).toBeNull();
    fireEvent.click(screen.getByText("Analytics settings"));
    expect(screen.getByText("Allow analytics")).toBeDefined();
  });
});
