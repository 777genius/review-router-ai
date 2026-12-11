"use client";

import { useEffect, useRef } from "react";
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
}): React.ReactElement {
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void signIn("identity", { callbackUrl }, { prompt: "none" }).catch(
      () => undefined,
    );
  }, [callbackUrl]);
  return (
    <p role="status" className="mt-6 text-sm leading-6 text-slate-400">
      Signing you back in...
    </p>
  );
}
