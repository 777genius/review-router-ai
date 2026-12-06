"use client";

import { useState, type ReactNode } from "react";
import {
  Button,
  DialogBackdrop,
  DialogDescription,
  DialogPopup,
  DialogPortal,
  DialogRoot,
  DialogTitle,
  DialogTrigger,
} from "@reviewrouter/ui";
import type { ProviderListDecision } from "../../application/provider-list-model";
import { dashboardErrorText } from "../../../dashboard-mutations/public";
import type { ProviderProfileActionResult } from "../../application/provider-setup-action-results";
import { useProviderSetupCompletion } from "../../adapters/outbound-http/provider-setup-api";
import { profileActionErrorText } from "../../application/provider-list-copy";

export function ConfirmActionDialog({
  triggerLabel,
  tone,
  decision,
  title,
  body,
  confirmLabel,
  workspaceId,
  run,
}: {
  readonly triggerLabel: string;
  readonly tone?: "danger";
  readonly decision: ProviderListDecision;
  readonly title: string;
  readonly body: ReactNode;
  readonly confirmLabel: string;
  readonly workspaceId: string;
  readonly run: () => Promise<ProviderProfileActionResult>;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const completion = useProviderSetupCompletion(workspaceId);

  async function confirm(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const result = await run();
      if (result.status === "error") {
        setError(profileActionErrorText(result));
        return;
      }
      await completion.complete();
      setOpen(false);
    } catch {
      setError(dashboardErrorText("dashboard_action_failed"));
    } finally {
      setPending(false);
    }
  }

  return (
    <DialogRoot
      open={open}
      onOpenChange={(next) => {
        if (!next && pending) return;
        setOpen(next);
        if (next) setError(null);
      }}
    >
      <DialogTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="sm"
            {...(tone ? { tone } : {})}
            className="min-h-9 rounded-lg px-3"
            disabled={!decision.allowed}
          />
        }
      >
        {triggerLabel}
      </DialogTrigger>
      <DialogPortal>
        <DialogBackdrop />
        <DialogPopup className="w-[min(94vw,30rem)]">
          <DialogTitle className="pr-8 text-cyan-50">{title}</DialogTitle>
          <DialogDescription className="text-sm leading-6 text-slate-300">
            {body}
          </DialogDescription>
          {error ? (
            <p role="alert" className="mt-3 text-sm leading-6 text-red-100">
              {error}
            </p>
          ) : null}
          <div className="mt-5 flex flex-wrap justify-end gap-3">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={pending}
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              {...(tone ? { tone, variant: "outline" as const } : {})}
              aria-busy={pending}
              disabled={pending}
              onClick={() => void confirm()}
            >
              {pending ? "Working..." : confirmLabel}
            </Button>
          </div>
        </DialogPopup>
      </DialogPortal>
    </DialogRoot>
  );
}
