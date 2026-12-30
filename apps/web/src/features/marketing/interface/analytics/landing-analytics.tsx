"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

const measurementId = "G-1C098WPQR3";
const publicPaths = new Set([
  "/",
  "/getting-started",
  "/providers",
  "/security",
  "/compare",
  "/support",
  "/ai-code-review/open-source",
  "/ai-code-review/self-hosted",
  "/ai-code-review/github",
  "/ai-code-review/gitlab",
]);

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    [key: `ga-disable-${string}`]: boolean | undefined;
  }
}

function referrerOrigin(): string {
  try {
    const referrer = new URL(document.referrer);
    return referrer.protocol === "https:" || referrer.protocol === "http:"
      ? `${referrer.origin}/`
      : "";
  } catch {
    return "";
  }
}

/** Only fixed public paths and event names are sent; query strings never are. */
export function LandingAnalytics(): null {
  const pathname = usePathname();
  const initialized = useRef(false);
  const lastPath = useRef<string | null>(null);
  const eligible = publicPaths.has(pathname);

  useEffect(() => {
    if (!eligible || location.hostname !== "reviewrouter.org") {
      window[`ga-disable-${measurementId}`] = true;
      lastPath.current = null;
      return;
    }
    window[`ga-disable-${measurementId}`] = false;
    if (!initialized.current) {
      window.dataLayer = window.dataLayer || [];
      window.gtag = function () {
        // Google consumes the arguments object as a gtag command.
        window.dataLayer?.push(arguments);
      };
      window.gtag("consent", "default", {
        analytics_storage: "granted",
        ad_storage: "denied",
        ad_user_data: "denied",
        ad_personalization: "denied",
      });
      // The tag can emit its own initial events before the config command.
      // Set safe defaults first so those events cannot pick up the raw URL.
      window.gtag("set", {
        page_location: `https://reviewrouter.org${pathname}`,
        page_referrer: referrerOrigin(),
      });
      window.gtag("js", new Date());
      window.gtag("config", measurementId, {
        send_page_view: false,
        allow_google_signals: false,
        allow_ad_personalization_signals: false,
        page_location: `https://reviewrouter.org${pathname}`,
        page_referrer: referrerOrigin(),
      });
      const script = document.createElement("script");
      script.async = true;
      script.src = `https://www.googletagmanager.com/gtag/js?id=${measurementId}`;
      document.head.appendChild(script);
      initialized.current = true;
    }
    window.gtag?.("set", {
      page_location: `https://reviewrouter.org${pathname}`,
      page_referrer: referrerOrigin(),
    });
    if (lastPath.current !== pathname) {
      window.gtag?.("event", "page_view", {
        page_location: `https://reviewrouter.org${pathname}`,
        page_referrer: referrerOrigin(),
        page_title: document.title,
      });
      lastPath.current = pathname;
    }
  }, [eligible, pathname]);

  useEffect(() => {
    if (!eligible || location.hostname !== "reviewrouter.org") return;
    const handleClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || !target.closest("button, a")) return;
      const marker = target.closest<HTMLElement>("[data-analytics-cta]");
      const name = marker?.dataset.analyticsCta;
      if (name === "install_github_app" || name === "connect_gitlab") {
        window.gtag?.("event", name, {
          page_location: "https://reviewrouter.org/",
          page_referrer: referrerOrigin(),
        });
      }
    };
    document.addEventListener("click", handleClick, true);
    return () => document.removeEventListener("click", handleClick, true);
  }, [eligible]);

  return null;
}
