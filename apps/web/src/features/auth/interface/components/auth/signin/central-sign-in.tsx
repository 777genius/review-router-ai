import Link from "next/link";
import { CircleAlert } from "lucide-react";
import { LogoMark } from "../../../../../site-identity/ui";
import {
  CentralLinkAccountButton,
  CentralSignInButton,
} from "./central-sign-in-button";
import type { CentralSignInState } from "./central-sign-in-state";

const notices = {
  failed: "Sign-in didn't finish. Please try again.",
  "link-failed":
    "Couldn't link an existing account. Try again or create a new one.",
  "link-expired": "That linking attempt expired. Please start again.",
} as const;

const textLink =
  "rounded-md underline-offset-4 transition hover:text-cyan-50 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300";

export function CentralSignIn({
  callbackUrl,
  state,
  adoptionEnabled,
}: {
  readonly callbackUrl: string;
  readonly state: CentralSignInState;
  readonly adoptionEnabled: boolean;
}): React.ReactElement {
  const notice = state.kind === "finish-link" ? undefined : state.notice;
  return (
    <main
      aria-labelledby="central-signin-title"
      className="mx-auto flex min-h-[min(40rem,calc(100svh-5rem))] w-full max-w-[27rem] flex-col items-center justify-center px-4 py-14 text-center sm:px-5"
    >
      <LogoMark size="sm" />
      {state.kind === "sign-in" ? (
        <Intro
          title="Sign in to ReviewRouter"
          body="Use your Agent Teams account to continue."
        />
      ) : state.kind === "choose-account" ? (
        <Intro
          title="Finish signing in"
          body={
            adoptionEnabled
              ? "Your Agent Teams account isn't linked to ReviewRouter yet. Link your existing account to keep your repositories, or create a new one."
              : "Your Agent Teams account isn't linked to ReviewRouter yet."
          }
        />
      ) : (
        <Intro
          title="Link your account"
          body="GitHub confirmed your existing ReviewRouter account. Sign in once more to finish linking it."
        />
      )}
      {notice === undefined ? null : (
        <p
          role="alert"
          className="mt-6 flex w-full items-start gap-2.5 rounded-xl border border-amber-300/25 bg-amber-300/[0.06] px-3.5 py-2.5 text-left text-sm leading-5 text-amber-100"
        >
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {notices[notice]}
        </p>
      )}
      <div className="mt-8 grid w-full gap-3">
        {state.kind === "sign-in" ? (
          <CentralSignInButton
            callbackUrl={callbackUrl}
            choice="existing-bound"
          >
            Sign in
          </CentralSignInButton>
        ) : state.kind === "choose-account" ? (
          <>
            {adoptionEnabled ? (
              <CentralLinkAccountButton callbackUrl={callbackUrl} />
            ) : null}
            <CentralSignInButton
              callbackUrl={callbackUrl}
              choice="explicit-new"
              variant={adoptionEnabled ? "outline" : "solid"}
            >
              Create a new account
            </CentralSignInButton>
          </>
        ) : (
          <CentralSignInButton
            callbackUrl={callbackUrl}
            choice="adopt-existing"
            adoptionIntent={state.adoptionIntent}
          >
            Finish linking
          </CentralSignInButton>
        )}
      </div>
      <p className="mt-8 text-sm text-slate-400">
        {state.kind === "finish-link" ? (
          <Link
            href={`/auth/signin?callbackUrl=${encodeURIComponent(callbackUrl)}`}
            className={textLink}
          >
            Cancel
          </Link>
        ) : (
          <Link href="/support" className={textLink}>
            {state.kind === "choose-account" && !adoptionEnabled
              ? "Used ReviewRouter before? Get help"
              : "Need help?"}
          </Link>
        )}
      </p>
    </main>
  );
}

function Intro({
  title,
  body,
}: {
  readonly title: string;
  readonly body: string;
}): React.ReactElement {
  return (
    <>
      <h1
        id="central-signin-title"
        className="mt-6 text-2xl font-semibold tracking-tight text-cyan-50 text-balance sm:text-[1.75rem]"
      >
        {title}
      </h1>
      <p className="mt-2.5 text-sm leading-6 text-slate-400 text-pretty sm:text-[0.95rem]">
        {body}
      </p>
    </>
  );
}
