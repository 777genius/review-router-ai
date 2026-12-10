"use client";

import { useState } from "react";
import { signIn } from "next-auth/react";
import { Button } from "@reviewrouter/ui";
import { showActionToast } from "../../../../../dashboard-mutations/ui";

/** Full-width actions: wide labels fit on desktop and wrap evenly on phones. */
const signInButton =
  "w-full whitespace-normal text-balance rounded-xl px-4 leading-snug";

export function CentralSignInButton({
  callbackUrl,
  choice,
  adoptionIntent,
  variant = "solid",
  children,
}: {
  readonly callbackUrl: string;
  readonly choice: "existing-bound" | "explicit-new" | "adopt-existing";
  readonly adoptionIntent?: string;
  readonly variant?: "solid" | "outline";
  readonly children: React.ReactNode;
}): React.ReactElement {
  const [pending, setPending] = useState(false);
  return (
    <Button
      type="button"
      size="lg"
      variant={variant}
      className={signInButton}
      disabled={pending}
      aria-busy={pending}
      onClick={() => {
        setPending(true);
        const authorization = {
          admission: choice,
          ...(adoptionIntent === undefined ? {} : { adoptionIntent }),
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

/** Starts the existing GitHub proof that links a ReviewRouter account. */
export function CentralLinkAccountButton({
  callbackUrl,
}: {
  readonly callbackUrl: string;
}): React.ReactElement {
  return (
    <form action="/api/auth/adoption" method="post">
      <input type="hidden" name="callbackUrl" value={callbackUrl} />
      <Button type="submit" size="lg" className={signInButton}>
        Link my existing ReviewRouter account
      </Button>
    </form>
  );
}
