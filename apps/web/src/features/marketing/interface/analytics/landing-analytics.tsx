"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

const measurementId = "G-1C098WPQR3";
const consentKey = "reviewrouter-analytics-consent";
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

function storedChoice(): "accepted" | "rejected" | null {
  try {
    const value = localStorage.getItem(consentKey);
    return value === "accepted" || value === "rejected" ? value : null;
  } catch {
    return null;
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
export function LandingAnalytics(): React.ReactElement | null {
  const pathname = usePathname();
  const [choice, setChoice] = useState<"accepted" | "rejected" | null>(null);
  const [ready, setReady] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const initialized = useRef(false);
  const lastPath = useRef<string | null>(null);
  const eligible = publicPaths.has(pathname);

  useEffect(() => {
    setChoice(storedChoice());
    setReady(true);
  }, []);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== consentKey) return;
      if (event.newValue !== "accepted") {
        window[`ga-disable-${measurementId}`] = true;
        location.reload();
      } else {
        setChoice("accepted");
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    if (!eligible) {
      window[`ga-disable-${measurementId}`] = true;
      lastPath.current = null;
      return;
    }
    if (
      !ready ||
      choice !== "accepted" ||
      !eligible ||
      location.hostname !== "reviewrouter.org"
    )
      return;
    window[`ga-disable-${measurementId}`] = false;
    if (!initialized.current) {
      window.dataLayer = window.dataLayer || [];
      window.gtag = function () {
        // Google consumes the arguments object as a gtag command.
        // eslint-disable-next-line prefer-rest-params
        window.dataLayer?.push(arguments);
      };
      window.gtag("consent", "default", {
        analytics_storage: "denied",
        ad_storage: "denied",
        ad_user_data: "denied",
        ad_personalization: "denied",
      });
      window.gtag("consent", "update", { analytics_storage: "granted" });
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
    if (lastPath.current !== pathname) {
      window.gtag?.("event", "page_view", {
        page_location: `https://reviewrouter.org${pathname}`,
        page_referrer: referrerOrigin(),
        page_title: document.title,
      });
      lastPath.current = pathname;
    }
  }, [choice, eligible, pathname, ready]);

  useEffect(() => {
    if (
      !eligible ||
      choice !== "accepted" ||
      location.hostname !== "reviewrouter.org"
    )
      return;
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
  }, [choice, eligible]);

  function saveChoice(value: "accepted" | "rejected") {
    try {
      localStorage.setItem(consentKey, value);
    } catch {
      return;
    }
    if (value === "rejected") {
      window[`ga-disable-${measurementId}`] = true;
      for (const name of ["_ga", `_ga_${measurementId.slice(2)}`]) {
        for (const domain of [
          "",
          "; domain=reviewrouter.org",
          "; domain=.reviewrouter.org",
        ]) {
          document.cookie = `${name}=; Max-Age=0; path=/${domain}; SameSite=Lax`;
        }
      }
      // Stop a tag already loaded in this browser session before continuing.
      location.reload();
      return;
    }
    setChoice(value);
    setShowSettings(false);
  }

  if (!ready || !eligible || location.hostname !== "reviewrouter.org")
    return null;
  const showBanner = choice === null || showSettings;
  if (!showBanner) {
    return (
      <button
        type="button"
        className="fixed bottom-3 left-3 z-50 rounded bg-slate-900 px-3 py-2 text-xs text-slate-300 underline"
        onClick={() => setShowSettings(true)}
      >
        Analytics settings
      </button>
    );
  }
  return (
    <aside
      aria-label="Analytics choice"
      className="fixed bottom-3 left-3 right-3 z-50 mx-auto max-w-2xl rounded-lg border border-slate-600 bg-slate-950 p-4 text-sm text-slate-200 shadow-xl"
    >
      <p>
        With your permission, Google Analytics measures visits to our public
        pages and clicks on the GitHub and GitLab setup buttons. We do not send
        URL query strings.{" "}
        <a className="text-cyan-300 underline" href="/privacy">
          Privacy policy
        </a>
      </p>
      <div className="mt-3 flex flex-wrap gap-3">
        <button
          type="button"
          className="rounded bg-cyan-300 px-4 py-2 font-semibold text-slate-950"
          onClick={() => saveChoice("accepted")}
        >
          Allow analytics
        </button>
        <button
          type="button"
          className="rounded border border-slate-500 px-4 py-2"
          onClick={() => saveChoice("rejected")}
        >
          Decline analytics
        </button>
      </div>
    </aside>
  );
}
