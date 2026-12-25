"use client";

import { useState } from "react";
import { signIn } from "next-auth/react";
import { Button } from "@reviewrouter/ui";
import {
  SourceProviderLogo,
  sourceProviderName,
  type SourceProvider,
} from "../../../../../provider-catalog/ui";
import { showActionToast } from "../../../../../dashboard-mutations/ui";

/**
 * Signs in or creates the account in one step. The broker hint sends Identity
 * straight to the provider; the server decides whether the account is new.
 */
export function CentralSignInButton({
  provider,
  brokerHint,
  callbackUrl,
  variant,
}: {
  readonly provider: SourceProvider;
  readonly brokerHint: string;
  readonly callbackUrl: string;
  readonly variant: "solid" | "outline";
}): React.ReactElement {
  const [pending, setPending] = useState(false);
  const name = sourceProviderName(provider);
  return (
    <Button
      type="button"
      size="lg"
      variant={variant}
      className="w-full rounded-xl px-4"
      disabled={pending}
      aria-busy={pending}
      onClick={() => {
        setPending(true);
        startCentralSignIn(brokerHint, callbackUrl, () => setPending(false));
      }}
    >
      <span className="grid size-6 shrink-0 place-items-center rounded-md bg-white">
        <SourceProviderLogo provider={provider} className="size-4" />
      </span>
      {pending ? `Opening ${name}...` : `Continue with ${name}`}
    </Button>
  );
}

/**
 * Sends Identity straight to one provider, so every sign-in entry point
 * returns to `callbackUrl` after a single provider round trip.
 */
export function startCentralSignIn(
  brokerHint: string,
  callbackUrl: string,
  onSettled: () => void,
): void {
  void signIn("identity", { callbackUrl }, { kc_idp_hint: brokerHint })
    .catch(() => {
      showActionToast({
        tone: "danger",
        title: "Sign in unavailable",
        body: "Sign in could not be started. Please try again.",
      });
    })
    .finally(onSettled);
}
