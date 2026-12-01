"use client";

import { useState } from "react";
import { signIn } from "next-auth/react";
import { Button } from "@reviewrouter/ui";
import { showActionToast } from "../../action-toast";

export function CentralSignInButton({
  callbackUrl,
  choice,
  brokerHint,
  children,
}: {
  readonly callbackUrl: string;
  readonly choice: "existing-bound" | "explicit-new";
  readonly brokerHint?: string;
  readonly children: React.ReactNode;
}): React.ReactElement {
  const [pending, setPending] = useState(false);
  return (
    <Button
      type="button"
      size="lg"
      variant={choice === "explicit-new" ? "outline" : "solid"}
      className="w-full whitespace-normal rounded-2xl"
      disabled={pending}
      aria-busy={pending}
      onClick={() => {
        setPending(true);
        const authorization = {
          admission: choice,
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
