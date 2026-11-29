"use client";

import { signOut } from "next-auth/react";

/** The public client owns CSRF. Navigate only after a successful response. */
export async function endBrowserSession(callbackUrl: string): Promise<void> {
  const response = await signOut({ callbackUrl, redirect: false });
  if (typeof response.url !== "string") throw new Error("sign_out_unavailable");
  const destination = new URL(response.url, window.location.origin);
  if (destination.origin !== window.location.origin)
    throw new Error("sign_out_destination_invalid");
  window.location.assign(destination.href);
}
