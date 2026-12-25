"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { signIn } from "next-auth/react";
import { LogoMark } from "../../../../../site-identity/ui";

// A return that has not left the page by now is stuck: offer the buttons.
const returnTimeoutMs = 10_000;

/**
 * Returns a browser whose short Identity session ended through Identity's
 * live SSO session, without a click. The same real sign-in runs (CSRF, PKCE,
 * state, nonce); a failure lands on the plain sign-in page. The page itself
 * (`children`) stays hidden while the return runs, so a visitor who is about
 * to be signed in never sees a sign-in form flash by.
 */
export function CentralSilentSignIn({
  callbackUrl,
  children,
}: {
  readonly callbackUrl: string;
  readonly children: ReactNode;
}): React.ReactElement {
  // One automatic attempt per page.
  const started = useRef(false);
  const [pending, setPending] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setPending(false), returnTimeoutMs);
    if (!started.current) {
      started.current = true;
      // A lost connection or a non-JSON proxy reply rejects before navigation.
      void signIn("identity", { callbackUrl }, { prompt: "none" }).catch(() =>
        setPending(false),
      );
    }
    return () => clearTimeout(timer);
  }, [callbackUrl]);
  if (!pending) return <>{children}</>;
  return (
    <main className="mx-auto flex min-h-[min(40rem,calc(100svh-5rem))] w-full max-w-[27rem] flex-col items-center justify-center px-4 py-14 text-center sm:px-5">
      <LogoMark size="sm" />
      <p role="status" className="mt-6 text-sm leading-6 text-slate-400">
        Signing you back in...
      </p>
    </main>
  );
}
