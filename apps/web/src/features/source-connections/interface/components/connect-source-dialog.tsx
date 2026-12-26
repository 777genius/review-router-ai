"use client";

import { Plus, X } from "lucide-react";
import {
  Button,
  type ButtonProps,
  DialogBackdrop,
  DialogClose,
  DialogDescription,
  DialogPopup,
  DialogPortal,
  DialogRoot,
  DialogTitle,
  DialogTrigger,
  LinkButton,
} from "@reviewrouter/ui";
import { SourceProviderLabel } from "../../../provider-catalog/ui";
import { GitLabConnectButton } from "./gitlab-connect-button";

type ConnectSourceDialogProps = {
  readonly appInstallUrl: string | null;
  readonly workspaceId?: string | null;
  readonly triggerLabel?: string;
  readonly triggerSize?: ButtonProps["size"];
  readonly triggerVariant?: ButtonProps["variant"];
  readonly triggerClassName?: string;
  /** Sources the workspace already has, below the two connect choices. */
  readonly connectedSources?: React.ReactNode;
  /** Opens the dialog from elsewhere, such as a menu item: no trigger then. */
  readonly controlled?: {
    readonly open: boolean;
    readonly onOpenChange: (open: boolean) => void;
    /** Where focus returns once the dialog closes. */
    readonly finalFocus: () => HTMLElement | null;
  };
};

export function ConnectSourceDialog({
  triggerLabel = "Connect source",
  triggerSize = "md",
  triggerVariant = "solid",
  triggerClassName = "",
  connectedSources,
  controlled,
}: ConnectSourceDialogProps): React.ReactElement {
  return (
    <DialogRoot
      {...(controlled
        ? { open: controlled.open, onOpenChange: controlled.onOpenChange }
        : {})}
    >
      {controlled ? null : (
        <DialogTrigger
          render={
            <Button
              type="button"
              variant={triggerVariant}
              size={triggerSize}
              className={triggerClassName}
            />
          }
        >
          <span className="inline-flex items-center gap-2">
            <Plus aria-hidden="true" className="size-4" />
            <span>{triggerLabel}</span>
          </span>
        </DialogTrigger>
      )}
      <DialogPortal>
        <DialogBackdrop className="z-50 bg-black/80 backdrop-blur-md" />
        <DialogPopup
          {...(controlled ? { finalFocus: controlled.finalFocus } : {})}
          className="z-[60] max-h-[86vh] w-[min(94vw,46rem)] overflow-y-auto border-cyan-200/20 bg-[var(--rr-surface-menu)] p-0 text-cyan-50 shadow-[0_30px_120px_rgba(0,0,0,0.62),0_0_90px_-48px_rgba(0,240,255,0.72)]"
        >
          <div className="relative p-5 sm:p-6">
            <DialogClose
              aria-label="Close source connection dialog"
              className="absolute right-4 top-4 grid h-9 w-9 place-items-center rounded-xl border border-white/10 text-slate-300 transition hover:border-cyan-200/35 hover:bg-cyan-300/[0.08] hover:text-cyan-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
            >
              <X aria-hidden="true" className="size-4" />
            </DialogClose>

            <div className="pr-10">
              <DialogTitle className="text-2xl font-semibold tracking-[-0.02em] text-cyan-50">
                Connect GitHub or GitLab
              </DialogTitle>
              <DialogDescription className="mt-2 max-w-3xl text-sm leading-6 text-slate-300">
                Choose where your code lives. You pick which repositories
                ReviewRouter can use, and your sign-in stays the same.
              </DialogDescription>
            </div>

            <div className="mt-6 grid gap-3 md:grid-cols-2">
              <SourceOption
                title="GitHub"
                body="Connect your account, then install the GitHub App on a user or organization. Each one becomes its own workspace."
                action={
                  <LinkButton
                    href="/account/repositories"
                    size="sm"
                    variant="outline"
                    className="w-full justify-center rounded-xl"
                  >
                    <SourceProviderLabel
                      provider="github"
                      label="Connect GitHub"
                      logoClassName="size-4 [html:not([data-theme=light])_&]:invert"
                    />
                  </LinkButton>
                }
              />
              <SourceOption
                title="GitLab"
                body="Connect your account, then choose the projects to review."
                action={
                  <GitLabConnectButton
                    size="sm"
                    className="w-full justify-center rounded-xl"
                  />
                }
              />
            </div>
            {connectedSources}
          </div>
        </DialogPopup>
      </DialogPortal>
    </DialogRoot>
  );
}

function SourceOption({
  title,
  body,
  action,
}: {
  readonly title: string;
  readonly body: string;
  readonly action: React.ReactNode;
}): React.ReactElement {
  return (
    <section className="grid content-between gap-5 rounded-2xl border border-cyan-200/10 bg-cyan-300/[0.045] p-4">
      <div>
        <h3 className="text-lg font-semibold text-cyan-50">{title}</h3>
        <p className="mt-2 text-sm leading-6 text-slate-300">{body}</p>
      </div>
      {action}
    </section>
  );
}
