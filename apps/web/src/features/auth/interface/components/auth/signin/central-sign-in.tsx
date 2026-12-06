import Link from "next/link";
import Image from "next/image";
import { Badge } from "@reviewrouter/ui";
import { CentralSignInButton } from "./central-sign-in-button";
import { CentralAdoption } from "./central-adoption";

export function CentralSignIn({
  callbackUrl,
  brokerHints,
  failed,
  adoptionEnabled = false,
  adoptionIntent,
  adoptionRestart = false,
}: {
  readonly callbackUrl: string;
  readonly brokerHints: Readonly<{
    github?: string;
    gitlab?: string;
    google?: string;
  }>;
  readonly failed: boolean;
  readonly adoptionEnabled?: boolean;
  readonly adoptionIntent?: string;
  readonly adoptionRestart?: boolean;
}): React.ReactElement {
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-10 sm:px-6">
      <section className="rounded-3xl border border-cyan-200/15 bg-[var(--rr-surface-panel)] p-6 sm:p-8">
        <Badge tone="accent">ReviewRouter account</Badge>
        <h1 className="mt-4 text-3xl font-semibold text-cyan-50">
          Sign in to ReviewRouter
        </h1>
        <p className="mt-3 text-sm leading-6 text-slate-300">
          Sign in with your Agent Teams AI Identity account. Repository
          connections and their permissions are managed separately.
        </p>
        {failed ? (
          <div
            role="alert"
            className="mt-5 rounded-xl border border-amber-300/30 p-4 text-sm text-slate-100"
          >
            {adoptionRestart
              ? "This connection attempt changed or expired. Start connecting again with the GitHub account you want to keep."
              : "Sign-in did not complete. Try again. An existing ReviewRouter account is not linked automatically by email or provider login."}
          </div>
        ) : null}
        {adoptionEnabled && adoptionIntent !== undefined ? (
          <CentralAdoption intent={adoptionIntent} callbackUrl={callbackUrl} />
        ) : (
          <>
            <div className="mt-6 grid gap-3">
              <CentralSignInButton
                callbackUrl={callbackUrl}
                choice="existing-bound"
              >
                Continue with Identity
              </CentralSignInButton>
              {brokerHints.github ? (
                <CentralSignInButton
                  callbackUrl={callbackUrl}
                  choice="existing-bound"
                  brokerHint={brokerHints.github}
                >
                  Continue with GitHub through Identity
                </CentralSignInButton>
              ) : null}
              {brokerHints.gitlab ? (
                <CentralSignInButton
                  callbackUrl={callbackUrl}
                  choice="existing-bound"
                  brokerHint={brokerHints.gitlab}
                >
                  Continue with GitLab.com through Identity
                </CentralSignInButton>
              ) : null}
              {brokerHints.google ? (
                <CentralSignInButton
                  callbackUrl={callbackUrl}
                  choice="existing-bound"
                  brokerHint={brokerHints.google}
                  appearance="google"
                >
                  <Image
                    src="/auth/google-g.png"
                    alt=""
                    width={200}
                    height={204}
                    className="h-5 w-auto shrink-0"
                    unoptimized
                  />
                  Continue with Google
                </CentralSignInButton>
              ) : null}
            </div>
            {adoptionEnabled ? (
              <CentralAdoption callbackUrl={callbackUrl} />
            ) : null}
            <div className="mt-8 border-t border-cyan-200/15 pt-6">
              <h2 className="text-lg font-semibold text-cyan-50">
                New to ReviewRouter?
              </h2>
              <p className="mb-4 mt-2 text-sm leading-6 text-slate-300">
                Create a separate local account only if you have no existing
                ReviewRouter account. This does not transfer repositories,
                workspaces, credentials or an older account.
              </p>
              <CentralSignInButton
                callbackUrl={callbackUrl}
                choice="explicit-new"
              >
                Create a separate ReviewRouter account
              </CentralSignInButton>
            </div>
          </>
        )}
        <Link
          href="/support"
          className="mt-6 inline-block text-sm text-cyan-200 underline underline-offset-4"
        >
          Get help with an existing account
        </Link>
      </section>
    </main>
  );
}
