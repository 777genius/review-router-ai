"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@reviewrouter/ui";
import { ActionToast } from "../../features/dashboard-mutations/ui";
import { dashboardErrorText } from "../../features/dashboard-mutations/public";
import { requestInstallationSyncClientAction } from "../../features/repository/adapters/actions/installation-sync-actions";
import { repositoryScanKey } from "../../features/repository/ui";
import { requestGitLabAccessCheck } from "./gitlab-access-check";

type Outcome = {
  readonly key: number;
  readonly tone: "success" | "danger";
  readonly title: string;
  readonly body: string;
};

/**
 * The one toolbar refresh of the selected workspace: rescans its GitHub
 * installations and rechecks the viewer's GitLab access, whichever it has.
 */
export function RefreshRepositories({
  workspaceId,
  actorId,
  githubInstallationIds,
  gitLab,
}: {
  readonly workspaceId: string;
  /** Owner of the list's scan query; set together with the installations. */
  readonly actorId: string | null;
  /** Only the installations the viewer may rescan. */
  readonly githubInstallationIds: readonly string[];
  readonly gitLab: boolean;
}): React.ReactElement {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [pending, startTransition] = useTransition();
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  async function rescan(githubInstallationId: string): Promise<void> {
    const formData = new FormData();
    formData.set("workspaceId", workspaceId);
    formData.set("githubInstallationId", githubInstallationId);
    const { params } = await requestInstallationSyncClientAction(formData);
    if (params.error) throw new Error(params.error);
  }

  async function refresh(): Promise<void> {
    const results = await Promise.allSettled([
      ...githubInstallationIds.map(rescan),
      ...(gitLab ? [requestGitLabAccessCheck()] : []),
    ]);
    const failure = results.find((result) => result.status === "rejected");
    setOutcome((current) => ({
      key: (current?.key ?? 0) + 1,
      ...(failure
        ? {
            tone: "danger" as const,
            title: "Could not refresh repositories",
            body: failure.reason?.message.startsWith("gitlab_")
              ? "Could not check GitLab access. Try again or reconnect GitLab."
              : dashboardErrorText(failure.reason?.message),
          }
        : {
            tone: "success" as const,
            title: "Refreshing repositories",
            body: "The list updates automatically.",
          }),
    }));
    if (actorId && githubInstallationIds.length > 0)
      void queryClient.invalidateQueries({
        queryKey: repositoryScanKey(actorId, workspaceId),
        exact: true,
      });
    if (gitLab) router.refresh();
  }

  return (
    <>
      {outcome ? <ActionToast {...outcome} key={outcome.key} /> : null}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={pending}
        onClick={() => startTransition(refresh)}
      >
        {pending ? "Refreshing..." : "Refresh repositories"}
      </Button>
    </>
  );
}
