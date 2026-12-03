"use client";

import { useState, type ReactNode } from "react";
import { signIn } from "next-auth/react";
import { Button, type ButtonProps } from "@reviewrouter/ui";
import { endBrowserSession } from "../src/auth/browser-sign-out";
import { showActionToast } from "../src/features/dashboard-mutations/interface/components/action-toast";
import { useAuthSignInConfiguration } from "./auth-sign-in-context";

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
  readonly provider: "github" | "gitlab";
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

  return (
    <Button
      {...props}
      type="button"
      disabled={pending || props.disabled}
      aria-busy={pending}
      onClick={() => {
        setPending(true);
        if (configuration.kind === "central") {
          window.location.assign(
            "/auth/signin?" + new URLSearchParams({ callbackUrl }),
          );
          return;
        }
        startSourceSignIn(provider, callbackUrl, () => {
          setPending(false);
        });
      }}
    >
      {pending ? (
        <ButtonPendingLabel
          label={
            configuration.kind === "central"
              ? "Opening sign-in..."
              : pendingLabel
          }
        />
      ) : configuration.kind === "central" ? (
        "Sign in"
      ) : (
        children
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
        if (configuration.kind === "central") {
          window.location.assign(
            "/auth/signin?" + new URLSearchParams({ callbackUrl }),
          );
          return;
        }
        startSourceSignIn("github", callbackUrl, () => {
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
          <span>
            {configuration.kind === "central"
              ? "Opening sign-in..."
              : "Opening GitHub..."}
          </span>
        </span>
      ) : configuration.kind === "central" ? (
        "Sign in"
      ) : (
        children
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

function startSourceSignIn(
  provider: "github" | "gitlab",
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
