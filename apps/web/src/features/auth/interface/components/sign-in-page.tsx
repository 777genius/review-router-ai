import Link from "next/link";
import { redirect } from "next/navigation";
import { CircleAlert } from "lucide-react";
import {
  GitHubSignInButton,
  GitLabSignInButton,
} from "./github-sign-in-button";
import { LogoMark } from "../../../site-identity/ui";
import { SourceProviderLabel } from "../../../provider-catalog/ui";
import { webAuth } from "../../application/auth-deployment";
import { CentralSignIn } from "./auth/signin/central-sign-in";
import { readCentralSignInError } from "./auth/signin/central-sign-in-state";

type SignInPageProps = {
  readonly searchParams?: Promise<
    Record<string, string | string[] | undefined>
  >;
};

const signInFailure = "Sign-in could not be completed. Please try again.";
const signInUnavailable = "Sign-in is unavailable. Contact support for help.";
const signInIssues: Readonly<Record<string, string>> = {
  OAuthSignin: "Sign-in could not start. Please try again.",
  AccessDenied: "Access denied. Try again with an account that has access.",
  Configuration: signInUnavailable,
};

const textLink =
  "rounded-md text-slate-400 underline-offset-4 transition hover:text-cyan-50 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300";

export async function SignInPage({
  searchParams,
}: SignInPageProps): Promise<React.ReactElement> {
  const params = searchParams ? await searchParams : {};
  const callbackUrl = readSafeCallbackUrl(readParam(params.callbackUrl));
  const error = readParam(params.error);
  const configuration = webAuth.publicConfiguration();
  if (configuration.kind === "central") {
    const notice = readCentralSignInError(error);
    // Two sign-in flows can overlap (the automatic return and a click, or a
    // double click): one finishes the session, the other lands here with an
    // error. A browser that is already signed in goes on instead of seeing it.
    if (error && (await webAuth.readSession().catch(() => null))?.session)
      redirect(callbackUrl);
    // A browser whose Identity session ended returns without a click, once per
    // navigation; a page that shows an error never starts a silent attempt.
    const silent = !error && (await webAuth.canSignInSilently());
    return (
      <CentralSignIn
        callbackUrl={callbackUrl}
        brokerHints={configuration.brokerHints}
        accountCreation={configuration.accountCreation}
        silent={silent}
        {...(notice === undefined ? {} : { error: notice })}
      />
    );
  }
  const { github, gitlab } = configuration;
  const signInAvailable = github || gitlab;
  const issue = !signInAvailable
    ? signInUnavailable
    : error
      ? (Object.hasOwn(signInIssues, error) && signInIssues[error]) ||
        signInFailure
      : null;

  return (
    <main
      aria-labelledby="signin-title"
      className="mx-auto flex min-h-[min(36rem,calc(100svh-5rem))] w-full max-w-sm flex-col items-center justify-center px-4 py-12 text-center sm:px-6"
    >
      <LogoMark size="sm" />
      <h1
        id="signin-title"
        className="mt-5 text-2xl font-semibold tracking-tight text-cyan-50 text-balance sm:text-[1.75rem]"
      >
        Sign in to ReviewRouter
      </h1>
      {issue ? (
        <p
          role="alert"
          className="mt-5 flex items-start gap-2 text-left text-sm leading-5 text-amber-100"
        >
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {issue}
        </p>
      ) : null}
      {signInAvailable ? (
        <div className="mt-6 grid w-full gap-3">
          {github ? (
            <GitHubSignInButton
              callbackUrl={callbackUrl}
              variant="outline"
              className="w-full"
            >
              <SourceProviderLabel
                provider="github"
                label="Continue with GitHub"
                logoClassName="size-5 shrink-0 rounded-sm bg-white p-0.5"
              />
            </GitHubSignInButton>
          ) : null}
          {gitlab ? (
            <GitLabSignInButton
              callbackUrl={callbackUrl}
              variant="outline"
              className="w-full"
            >
              <SourceProviderLabel
                provider="gitlab"
                label="Continue with GitLab"
                logoClassName="size-5 shrink-0 rounded-sm bg-white p-0.5"
              />
            </GitLabSignInButton>
          ) : null}
        </div>
      ) : null}
      <div className="mt-6 flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm">
        <Link href="/" className={textLink}>
          Back to home
        </Link>
        <Link href="/support" className={textLink}>
          Need help?
        </Link>
      </div>
    </main>
  );
}

function readParam(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

function readSafeCallbackUrl(value: string | null): string {
  // Browsers read "/\\host" like "//host"; control characters are never a path.
  if (
    !value ||
    [...value].some((character) => {
      const code = character.charCodeAt(0);
      return character === "\\" || code < 32 || code === 127;
    })
  )
    return "/dashboard";

  if (value.startsWith("/") && !value.startsWith("//")) {
    return value;
  }

  try {
    const parsed = new URL(value);
    if (
      parsed.origin === process.env.NEXTAUTH_URL &&
      !parsed.pathname.startsWith("//")
    ) {
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
  } catch {
    return "/dashboard";
  }

  return "/dashboard";
}
