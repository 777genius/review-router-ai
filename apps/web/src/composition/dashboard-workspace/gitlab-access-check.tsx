"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, LinkButton } from "@reviewrouter/ui";
import type { DashboardRepositoryAccessScope } from "../../features/repository/server";

/**
 * GitLab roles are checked from the browser, never while a page renders.
 * `full` runs the check once each time nothing fresh is cached and offers the
 * button; `auto` runs the same check and shows only a failure; `action` is the
 * on-demand toolbar control of a GitLab workspace and never checks by itself.
 */
export function GitLabAccessCheck({
  state,
  mode = "full",
}: {
  readonly state: DashboardRepositoryAccessScope["gitLab"];
  readonly mode?: "full" | "auto" | "action";
}): React.ReactElement | null {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const started = useRef(false);

  async function check(): Promise<void> {
    setPending(true);
    setFailed(false);
    try {
      const response = await fetch("/api/connections/gitlab/access", {
        method: "POST",
        credentials: "same-origin",
      });
      if (!response.ok) throw new Error("gitlab_access_check_failed");
      router.refresh();
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  useEffect(() => {
    if (state !== "check_needed" || mode === "action") {
      started.current = false;
      return;
    }
    if (started.current) return;
    started.current = true;
    void check();
  });

  if (!state) return null;
  if (mode === "auto")
    return failed ? (
      <p role="alert" className="mb-4 text-right text-sm text-amber-100">
        Could not check GitLab access. Reload to try again or{" "}
        <a href="/account/repositories" className="underline">
          reconnect GitLab
        </a>
        .
      </p>
    ) : null;
  const variant = mode === "action" ? "ghost" : "outline";
  if (state === "not_connected")
    return (
      <LinkButton href="/account/repositories" variant={variant} size="sm">
        Connect GitLab
      </LinkButton>
    );
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant={variant}
        size="sm"
        disabled={pending}
        onClick={() => void check()}
      >
        {pending ? "Checking GitLab..." : "Refresh GitLab access"}
      </Button>
      {failed ? (
        <p role="alert" className="text-sm text-amber-100">
          Could not check GitLab access. Try again or reconnect GitLab.
        </p>
      ) : null}
    </div>
  );
}
