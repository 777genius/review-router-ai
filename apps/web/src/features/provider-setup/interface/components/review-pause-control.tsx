"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Checkbox } from "@reviewrouter/ui";
import { saveReviewPauseClientAction } from "../../adapters/actions/review-pause-actions";

export function ReviewPauseControl({
  workspaceId,
  repositoryId,
  paused,
  revision = "0",
  workspacePaused = false,
  canEdit,
}: {
  readonly workspaceId: string;
  readonly repositoryId?: string;
  readonly paused: boolean;
  readonly revision?: string | undefined;
  readonly workspacePaused?: boolean;
  readonly canEdit: boolean;
}): React.ReactElement {
  const router = useRouter();
  const [checked, setChecked] = useState(paused);
  const [status, setStatus] = useState<"idle" | "saving" | "error">("idle");
  const desired = useRef(paused);
  const saved = useRef(paused);
  const savedRevision = useRef(revision);
  const inFlight = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
        void flush();
      }
    };
  }, []);

  useEffect(() => {
    if (inFlight.current) return;
    saved.current = paused;
    savedRevision.current = revision;
    // A choice still being debounced wins and is compared with this value.
    if (timer.current) return;
    desired.current = paused;
    setChecked(paused);
  }, [paused, revision, workspaceId, repositoryId]);

  async function flush() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (inFlight.current || desired.current === saved.current) {
      if (!inFlight.current && mounted.current) setStatus("idle");
      return;
    }
    const value = desired.current;
    inFlight.current = true;
    if (mounted.current) setStatus("saving");
    const data = new FormData();
    data.set("workspaceId", workspaceId);
    data.set("expectedVersion", savedRevision.current);
    if (repositoryId) data.set("repositoryId", repositoryId);
    if (value) data.set("reviewsPaused", "on");
    let success: boolean;
    let nextRevision: string | undefined;
    try {
      const result = await saveReviewPauseClientAction(data);
      success = !result.params.error;
      nextRevision = result.params.version;
    } catch {
      success = false;
    }
    inFlight.current = false;
    if (success) {
      saved.current = value;
      if (nextRevision) savedRevision.current = nextRevision;
      if (desired.current !== value) {
        void flush();
      } else {
        if (mounted.current) setStatus("idle");
        router.refresh();
      }
    } else if (mounted.current) {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      // The server may have committed before its acknowledgement was lost.
      // Do not claim that the old value was restored or send another write.
      setStatus("error");
    }
  }

  const label = repositoryId
    ? "Pause reviews for this repository"
    : "Pause reviews for this workspace";
  return (
    <section
      aria-label={label}
      className="grid gap-3 border-b border-cyan-200/10 py-5"
    >
      <label className="flex items-start gap-3">
        <Checkbox
          checked={checked}
          disabled={!canEdit || status === "error"}
          className="mt-0.5"
          onChange={(event) => {
            const value = event.currentTarget.checked;
            desired.current = value;
            setChecked(value);
            setStatus("saving");
            if (timer.current) clearTimeout(timer.current);
            timer.current = setTimeout(() => void flush(), 400);
          }}
        />
        <span>
          <span className="block text-sm font-semibold text-cyan-50">
            {label}
          </span>
          <span className="mt-1 block max-w-2xl text-sm leading-6 text-slate-400">
            Stop new automatic and manual reviews. Reviews already running
            finish normally. Queued reviews wait until resumed, then follow the
            usual review checks.
          </span>
        </span>
      </label>
      {workspacePaused && repositoryId ? (
        <p className="text-sm text-slate-400">
          Workspace reviews are paused. This repository’s setting applies when
          the workspace resumes.
        </p>
      ) : null}
      {status !== "idle" ? (
        <p
          role="status"
          className={
            status === "error"
              ? "text-sm text-rose-300"
              : "text-sm text-slate-400"
          }
        >
          {status === "error"
            ? "Could not confirm this change. Reload the page to check the saved setting."
            : "Saving…"}
        </p>
      ) : null}
    </section>
  );
}
