"use client";

import { useState } from "react";
import { signIn } from "next-auth/react";
import { Button } from "@reviewrouter/ui";
import { showActionToast } from "../../../../../dashboard-mutations/ui";

export function CentralSignInButton({
  callbackUrl,
  choice,
  adoptionIntent,
  brokerHint,
  appearance,
  children,
}: {
  readonly callbackUrl: string;
  readonly choice: "existing-bound" | "explicit-new" | "adopt-existing";
  readonly adoptionIntent?: string;
  readonly brokerHint?: string;
  readonly appearance?: "google";
  readonly children: React.ReactNode;
}): React.ReactElement {
  const [pending, setPending] = useState(false);
  return (
    <Button
      type="button"
      size="lg"
      variant={
        choice === "explicit-new" || appearance === "google"
          ? "outline"
          : "solid"
      }
      className={
        appearance === "google"
          ? "w-full gap-[10px] whitespace-normal rounded-2xl border-[#747775] bg-white px-3 text-sm font-medium leading-5 tracking-[0.25px] text-[#1f1f1f] hover:border-[#747775] hover:bg-[#f2f2f2]"
          : "w-full whitespace-normal rounded-2xl"
      }
      style={
        appearance === "google"
          ? { fontFamily: "'Roboto', Arial, sans-serif" }
          : undefined
      }
      disabled={pending}
      aria-busy={pending}
      onClick={() => {
        setPending(true);
        const authorization = {
          admission: choice,
          ...(adoptionIntent === undefined ? {} : { adoptionIntent }),
          ...(brokerHint === undefined ? {} : { kc_idp_hint: brokerHint }),
        };
        void signIn("identity", { callbackUrl }, authorization)
          .catch(() => {
            showActionToast({
              tone: "danger",
              title: "Sign in unavailable",
              body: "Sign in could not be started. Please try again.",
            });
          })
          .finally(() => setPending(false));
      }}
    >
      {pending ? "Opening sign-in..." : children}
    </Button>
  );
}
