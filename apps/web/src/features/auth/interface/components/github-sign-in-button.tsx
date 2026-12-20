"use client";

import { useState, type ReactNode } from "react";
import { signIn } from "next-auth/react";
import { Button, type ButtonProps } from "@reviewrouter/ui";
import { endBrowserSession } from "../../application/browser-sign-out";
import { showActionToast } from "../../../dashboard-mutations/ui";
import { useAuthSignInConfiguration } from "./auth-sign-in-context";
import { startCentralSignIn } from "./auth/signin/central-sign-in-button";
import type { WebAuthPublicConfiguration } from "../../application/composition";

type GitHubSignInButtonProps = Omit<
  ButtonProps,
  "children" | "onClick" | "type"
> & {
  readonly callbackUrl: string;
  readonly children: ReactNode;
  readonly pendingLabel?: string;
};

export function GitHubSignInButton({
  callbackUrl,
  children,
  pendingLabel = "Opening GitHub...",
  ...props
}: GitHubSignInButtonProps): React.ReactElement {
  return (
    <SourceSignInButton
      {...props}
      provider="github"
      callbackUrl={callbackUrl}
      pendingLabel={pendingLabel}
    >
      {children}
    </SourceSignInButton>
  );
}

export function GitLabSignInButton({
  callbackUrl,
  children,
  pendingLabel = "Opening GitLab...",
  ...props
}: GitHubSignInButtonProps): React.ReactElement {
  return (
    <SourceSignInButton
      {...props}
      provider="gitlab"
      callbackUrl={callbackUrl}
      pendingLabel={pendingLabel}
    >
      {children}
    </SourceSignInButton>
  );
}

type SourceSignInButtonProps = Omit<GitHubSignInButtonProps, "pendingLabel"> & {
  readonly provider: SignInProvider;
  readonly pendingLabel: string;
};

function SourceSignInButton({
  provider,
  callbackUrl,
  children,
  pendingLabel,
  ...props
}: SourceSignInButtonProps): React.ReactElement {
  const [pending, setPending] = useState(false);
  const configuration = useAuthSignInConfiguration();
  const direct = signsInDirectly(configuration, provider);

  return (
    <Button
      {...props}
      type="button"
      disabled={pending || props.disabled}
      aria-busy={pending}
      onClick={() => {
        setPending(true);
        beginSignIn(configuration, provider, callbackUrl, () => {
          setPending(false);
        });
      }}
    >
      {pending ? (
        <ButtonPendingLabel
          label={direct ? pendingLabel : "Opening sign-in..."}
        />
      ) : direct ? (
        children
      ) : (
        "Sign in"
      )}
    </Button>
  );
}

type GitHubSignInInlineButtonProps = {
  readonly callbackUrl: string;
  readonly children: ReactNode;
  readonly className?: string;
};

export function GitHubSignInInlineButton({
  callbackUrl,
  children,
  className = "",
}: GitHubSignInInlineButtonProps): React.ReactElement {
  const [pending, setPending] = useState(false);
  const configuration = useAuthSignInConfiguration();
  const direct = signsInDirectly(configuration, "github");

  return (
    <button
      type="button"
      disabled={pending}
      aria-busy={pending}
      className={[
        "inline cursor-pointer bg-transparent p-0 text-left disabled:cursor-wait disabled:opacity-70",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      onClick={() => {
        setPending(true);
        beginSignIn(configuration, "github", callbackUrl, () => {
          setPending(false);
        });
      }}
    >
      {pending ? (
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="h-3 w-3 animate-spin rounded-full border-2 border-current border-r-transparent"
          />
          <span>{direct ? "Opening GitHub..." : "Opening sign-in..."}</span>
        </span>
      ) : direct ? (
        children
      ) : (
        "Sign in"
      )}
    </button>
  );
}

type GitHubSignOutButtonProps = Omit<
  ButtonProps,
  "children" | "onClick" | "type"
> & {
  readonly callbackUrl?: string;
  readonly children?: ReactNode;
  readonly pendingLabel?: string;
};

export function GitHubSignOutButton({
  callbackUrl = "/",
  children = "Sign out",
  pendingLabel = "Signing out...",
  ...props
}: GitHubSignOutButtonProps): React.ReactElement {
  const [pending, setPending] = useState(false);

  return (
    <Button
      {...props}
      type="button"
      disabled={pending || props.disabled}
      onClick={() => {
        setPending(true);
        void endBrowserSession(callbackUrl)
          .catch(() => {
            showActionToast({
              tone: "danger",
              title: "Sign out unavailable",
              body: "Sign out could not be confirmed. Please try again.",
            });
          })
          .finally(() => {
            setPending(false);
          });
      }}
    >
      {pending ? <ButtonPendingLabel label={pendingLabel} /> : children}
    </Button>
  );
}

function ButtonPendingLabel({ label }: { readonly label: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span
        aria-hidden="true"
        className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-r-transparent"
      />
      <span>{label}</span>
    </span>
  );
}

type SignInProvider = "github" | "gitlab";

/**
 * Whether one click goes straight to the provider. Central sign-in without a
 * broker for this provider falls back to the sign-in page, where the visitor
 * chooses among the providers that are configured.
 */
function signsInDirectly(
  configuration: WebAuthPublicConfiguration,
  provider: SignInProvider,
): boolean {
  return (
    configuration.kind === "native" ||
    configuration.brokerHints[provider] !== undefined
  );
}

/**
 * Every entry point starts the same provider round trip as the sign-in page,
 * so GitHub and GitLab both return to `callbackUrl` without a second click.
 */
function beginSignIn(
  configuration: WebAuthPublicConfiguration,
  provider: SignInProvider,
  callbackUrl: string,
  onSettled: () => void,
): void {
  if (configuration.kind === "native") {
    startSourceSignIn(provider, callbackUrl, onSettled);
    return;
  }
  const brokerHint = configuration.brokerHints[provider];
  if (brokerHint === undefined) {
    window.location.assign(
      "/auth/signin?" + new URLSearchParams({ callbackUrl }),
    );
    return;
  }
  startCentralSignIn(brokerHint, callbackUrl, onSettled);
}

function startSourceSignIn(
  provider: SignInProvider,
  callbackUrl: string,
  onSettled: () => void,
): void {
  const start = () => {
    void signIn(provider, { callbackUrl }).finally(onSettled);
  };

  if (typeof window === "undefined") {
    start();
    return;
  }

  window.requestAnimationFrame(start);
}
