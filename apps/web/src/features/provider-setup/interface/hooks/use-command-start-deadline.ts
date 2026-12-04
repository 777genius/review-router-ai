"use client";

import { useEffect, useState } from "react";

/** Updates presentation only; elapsed time must never issue or recover setup. */
export function useCommandStartDeadline(expiresAt: string | null): boolean {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (!expiresAt) return;
    const refresh = () => setNow(Date.now());
    const remaining = Date.parse(expiresAt) - Date.now();
    const timer =
      remaining > 0
        ? window.setTimeout(refresh, Math.min(remaining + 1, 2_147_483_647))
        : null;
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [expiresAt]);
  return expiresAt !== null && Date.parse(expiresAt) <= now;
}
