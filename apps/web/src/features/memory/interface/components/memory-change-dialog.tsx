"use client";

import { useRef } from "react";
import { useMutation } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import {
  Button,
  DialogBackdrop,
  DialogDescription,
  DialogFooter,
  DialogPopup,
  DialogPortal,
  DialogRoot,
  DialogTitle,
} from "@reviewrouter/ui";
import {
  MemoryDashboardApiError,
  type MemoryDashboardApi,
} from "../../adapters/outbound-http/memory-dashboard-api";
import type {
  MemoryDashboardMutation,
  MemoryEntryView,
  MemoryOperationView,
} from "../../application/memory-knowledge-view";

export type Dialog = (
  | { readonly action: "save"; readonly entry: MemoryEntryView | null }
  | { readonly action: "retire" | "forget"; readonly entry: MemoryEntryView }
) & { readonly requestId?: string };

type Draft = { body: string; topics: string };

export const inputClass =
  "w-full rounded-xl border border-white/15 bg-slate-950/70 px-3 py-2.5 text-sm text-slate-100 outline-none focus:border-cyan-300 focus:ring-1 focus:ring-cyan-300 disabled:opacity-60";

export function MemoryChangeDialog({
  dialog,
  selection,
  api,
  onClose,
  onAccepted,
  initialRequest,
  onRequest,
  onRejected,
}: {
  readonly dialog: Dialog;
  readonly selection: { workspaceId: string; repositoryId: string | null };
  readonly api: MemoryDashboardApi;
  readonly onClose: () => void;
  readonly onAccepted: (
    operation: MemoryOperationView,
    input: MemoryDashboardMutation,
  ) => Promise<void>;
  readonly initialRequest: MemoryDashboardMutation | null;
  readonly onRequest: (request: MemoryDashboardMutation) => void;
  readonly onRejected: (commandId: string) => void;
}): React.ReactElement {
  const form = useForm<Draft>({
    defaultValues: {
      body:
        initialRequest?.action === "save"
          ? initialRequest.body
          : (dialog.entry?.body ?? ""),
      topics:
        initialRequest?.action === "save"
          ? initialRequest.topics.join(", ")
          : (dialog.entry?.topics.join(", ") ?? ""),
    },
  });
  // A transport failure may have happened after acceptance. Keep this exact
  // envelope and UUID for every retry; do not manufacture another approval.
  const request = useRef<MemoryDashboardMutation | null>(initialRequest);
  const mutation = useMutation({
    mutationFn: (input: MemoryDashboardMutation) => api.mutate(input),
    retry: false,
    onSuccess: (result, input) => onAccepted(result, input),
    onError: (error) => {
      if (
        error instanceof MemoryDashboardApiError &&
        [400, 403, 404, 409, 413].includes(error.status)
      ) {
        const rejectedId = request.current?.commandId;
        request.current = null;
        if (rejectedId) onRejected(rejectedId);
      }
    },
  });
  const locked = request.current !== null;
  const submit = form.handleSubmit((draft) => {
    if (!request.current) {
      request.current = {
        ...selection,
        commandId: crypto.randomUUID(),
        entryId: dialog.entry?.id ?? null,
        expectedRevision: dialog.entry?.revision ?? null,
        ...(dialog.action === "save"
          ? {
              action: "save",
              body: draft.body.trim(),
              topics: [
                ...new Set(
                  draft.topics
                    .split(",")
                    .map((topic) => topic.trim())
                    .filter(Boolean),
                ),
              ],
            }
          : { action: dialog.action }),
      };
    }
    onRequest(request.current);
    mutation.mutate(request.current);
  });
  const title =
    dialog.action === "save"
      ? dialog.entry
        ? "Edit memory"
        : "Add memory"
      : dialog.action === "retire"
        ? "Stop using this memory?"
        : "Forget this memory?";
  return (
    <DialogRoot
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPortal>
        <DialogBackdrop />
        <DialogPopup>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {dialog.action === "save"
              ? "Write a specific, approved rule for future reviews. Keep secrets and personal information out of memory."
              : dialog.action === "retire"
                ? "This memory will no longer be used in new reviews. You can add a new memory later if your team needs it."
                : "This removes the memory from new reviews and requests deletion of its stored text. Cleanup may take time. This cannot be undone."}
          </DialogDescription>
          <form onSubmit={submit} className="mt-5 space-y-4">
            {dialog.action === "save" ? (
              <>
                <label className="grid gap-2 text-sm font-medium">
                  Memory text
                  <textarea
                    aria-invalid={form.formState.errors.body ? true : undefined}
                    aria-describedby={
                      form.formState.errors.body
                        ? "memory-body-error"
                        : undefined
                    }
                    rows={5}
                    maxLength={1_000}
                    disabled={locked}
                    className={inputClass}
                    {...form.register("body", {
                      required: "Enter a rule to remember.",
                      validate: (value) =>
                        value.trim().length > 0 || "Enter a rule to remember.",
                    })}
                  />
                </label>
                {form.formState.errors.body ? (
                  <p
                    id="memory-body-error"
                    role="alert"
                    className="text-sm text-red-200"
                  >
                    {form.formState.errors.body.message}
                  </p>
                ) : null}
                <label className="grid gap-2 text-sm font-medium">
                  Topics{" "}
                  <span className="text-xs font-normal text-slate-400">
                    Optional · comma separated, e.g. testing, database
                  </span>
                  <input
                    aria-invalid={
                      form.formState.errors.topics ? true : undefined
                    }
                    aria-describedby={
                      form.formState.errors.topics
                        ? "memory-topics-error"
                        : undefined
                    }
                    disabled={locked}
                    className={inputClass}
                    {...form.register("topics", {
                      validate: (value) => {
                        const topics = value
                          .split(",")
                          .map((topic) => topic.trim())
                          .filter(Boolean);
                        return (
                          (topics.length <= 20 &&
                            topics.every(
                              (topic) =>
                                /^[a-zA-Z0-9_-]{1,100}$/.test(topic) &&
                                !topic.startsWith("rr_"),
                            )) ||
                          "Use up to 20 short topics with letters, numbers, dashes or underscores."
                        );
                      },
                    })}
                  />
                </label>
                {form.formState.errors.topics ? (
                  <p
                    id="memory-topics-error"
                    role="alert"
                    className="text-sm text-red-200"
                  >
                    {form.formState.errors.topics.message}
                  </p>
                ) : null}
              </>
            ) : (
              <blockquote className="whitespace-pre-wrap break-words border-l-2 border-white/15 pl-4 text-sm leading-6 text-slate-300">
                {dialog.entry.body ?? "The text is currently unavailable."}
              </blockquote>
            )}
            {mutation.isError ? (
              <p
                role="alert"
                className="rounded-lg border border-amber-300/20 bg-amber-300/5 p-3 text-sm leading-6 text-amber-100"
              >
                {mutation.error instanceof MemoryDashboardApiError
                  ? mutation.error.message
                  : "We could not confirm the outcome."}{" "}
                {locked
                  ? "Retry sends the same request. Your draft is locked until its outcome is known."
                  : "No change was accepted. Check this form or close it and refresh before trying again."}
              </p>
            ) : null}
            <DialogFooter>
              <Button variant="ghost" type="button" onClick={onClose}>
                {locked ? "Close and check status" : "Cancel"}
              </Button>
              <Button
                type="submit"
                tone={dialog.action === "forget" ? "danger" : "accent"}
                disabled={mutation.isPending}
              >
                {mutation.isPending
                  ? "Submitting…"
                  : locked
                    ? "Retry same request"
                    : mutation.isError
                      ? "Try again"
                      : dialog.action === "save"
                        ? "Submit memory"
                        : dialog.action === "retire"
                          ? "Stop using memory"
                          : "Forget memory"}
              </Button>
            </DialogFooter>
          </form>
        </DialogPopup>
      </DialogPortal>
    </DialogRoot>
  );
}
