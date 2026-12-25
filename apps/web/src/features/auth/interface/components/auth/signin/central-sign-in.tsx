import Link from "next/link";
import { CircleAlert } from "lucide-react";
import { LogoMark } from "../../../../../site-identity/ui";
import type { CentralSignInError } from "../../../../application/central-auth-configuration";
import { CentralSignInButton } from "./central-sign-in-button";
import { CentralSilentSignIn } from "./central-silent-sign-in";

const notices: Record<CentralSignInError, string> = {
  SignInFailed: "Sign-in didn't finish. Please try again.",
  SignInExpired: "Sign-in took too long. Please try again.",
  AccountNotLinked:
    "Your ReviewRouter account is still being set up. Please contact support.",
  AccountUnavailable:
    "This account can't sign in to ReviewRouter. Contact support if this is unexpected.",
};

const textLink =
  "rounded-md underline-offset-4 transition hover:text-cyan-50 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300";

/** One action signs in, or creates the account when creation is open. */
export function CentralSignIn({
  callbackUrl,
  brokerHints,
  accountCreation,
  error,
  silent = false,
}: {
  readonly callbackUrl: string;
  readonly brokerHints: Readonly<{ github?: string; gitlab?: string }>;
  readonly accountCreation: "closed" | "automatic";
  readonly error?: CentralSignInError;
  /** Return this browser to its ended session without a click. */
  readonly silent?: boolean;
}): React.ReactElement {
  const available =
    brokerHints.github !== undefined || brokerHints.gitlab !== undefined;
  const providers = [
    ...(brokerHints.github === undefined ? [] : ["GitHub"]),
    ...(brokerHints.gitlab === undefined ? [] : ["GitLab"]),
  ].join(" or ");
  const page = (
    <main
      aria-labelledby="central-signin-title"
      className="mx-auto flex min-h-[min(40rem,calc(100svh-5rem))] w-full max-w-[27rem] flex-col items-center justify-center px-4 py-14 text-center sm:px-5"
    >
      <LogoMark size="sm" />
      <h1
        id="central-signin-title"
        className="mt-6 text-2xl font-semibold tracking-tight text-cyan-50 text-balance sm:text-[1.75rem]"
      >
        Sign in to ReviewRouter
      </h1>
      <p className="mt-2.5 text-sm leading-6 text-slate-400 text-pretty sm:text-[0.95rem]">
        {!available
          ? "Sign-in isn't available right now. Please try again later."
          : accountCreation === "automatic"
            ? `Use your ${providers} account. New here? Your account is created on first sign-in.`
            : `Use your ${providers} account.`}
      </p>
      {error === undefined ? null : (
        <p
          role="alert"
          className="mt-6 flex w-full items-start gap-2.5 rounded-xl border border-amber-300/25 bg-amber-300/[0.06] px-3.5 py-2.5 text-left text-sm leading-5 text-amber-100"
        >
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {notices[error]}
        </p>
      )}
      {available ? (
        <div className="mt-8 grid w-full gap-3">
          {brokerHints.github === undefined ? null : (
            <CentralSignInButton
              provider="github"
              brokerHint={brokerHints.github}
              callbackUrl={callbackUrl}
              variant="solid"
            />
          )}
          {brokerHints.gitlab === undefined ? null : (
            <CentralSignInButton
              provider="gitlab"
              brokerHint={brokerHints.gitlab}
              callbackUrl={callbackUrl}
              variant={brokerHints.github === undefined ? "solid" : "outline"}
            />
          )}
        </div>
      ) : null}
      <p className="mt-8 text-sm text-slate-400">
        <Link href="/support" className={textLink}>
          Need help?
        </Link>
      </p>
    </main>
  );
  return available && silent ? (
    <CentralSilentSignIn callbackUrl={callbackUrl}>{page}</CentralSilentSignIn>
  ) : (
    page
  );
}
