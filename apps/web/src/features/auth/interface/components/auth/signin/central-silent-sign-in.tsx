"use client";

import { useEffect, useRef, useState } from "react";
import { signIn } from "next-auth/react";

/**
 * Returns a browser whose short Identity session ended through Identity's
 * live SSO session, without a click. The same real sign-in runs (CSRF, PKCE,
 * state, nonce); a failure lands on the plain sign-in page.
 */
export function CentralSilentSignIn({
  callbackUrl,
}: {
  readonly callbackUrl: string;
}): React.ReactElement | null {
  // One automatic attempt per page; the sign-in buttons never depend on it.
  const started = useRef(false);
  const [pending, setPending] = useState(true);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    // A lost connection or a non-JSON proxy reply rejects before navigation:
    // drop the status and leave the plain sign-in buttons.
    void signIn("identity", { callbackUrl }, { prompt: "none" }).catch(() =>
      setPending(false),
    );
  }, [callbackUrl]);
  if (!pending) return null;
  return (
    <p role="status" className="mt-6 text-sm leading-6 text-slate-400">
      Signing you back in...
    </p>
  );
}
