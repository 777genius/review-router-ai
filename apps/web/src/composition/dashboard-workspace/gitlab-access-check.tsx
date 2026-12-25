"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, LinkButton } from "@reviewrouter/ui";
import type { DashboardRepositoryAccessScope } from "../../features/repository/server";

/**
 * GitLab roles are checked from the browser, never while a page renders. Runs
 * once each time nothing fresh is cached; the button repeats it on demand.
 * `quiet` keeps the automatic check but shows only a failure.
 */
export function GitLabAccessCheck({
  state,
  quiet = false,
}: {
  readonly state: DashboardRepositoryAccessScope["gitLab"];
  readonly quiet?: boolean;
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
    if (state !== "check_needed") {
      started.current = false;
      return;
    }
    if (started.current) return;
    started.current = true;
    void check();
  });

  if (!state || (quiet && !failed)) return null;
  if (state === "not_connected")
    return (
      <LinkButton href="/account/repositories" variant="outline" size="sm">
        Connect GitLab
      </LinkButton>
    );
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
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
