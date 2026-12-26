"use client";

import { useEffect, useRef, type MouseEvent } from "react";
import type { ProviderApiKeyRepositoryResult } from "@reviewrouter/features-provider-setup";
import { Badge, Button, LinkButton } from "@reviewrouter/ui";
import { ManagedKeyResults } from "./managed-key-results";
import { repositoryCountLabel } from "../../application/provider-setup-model";
import { dashboardSectionHref } from "../../../dashboard-navigation/public";
import type { ProviderSetupAssignmentResult } from "../../application/provider-setup-action-results";
import { assignmentText } from "../../application/provider-setup-dialog-copy";

export function WorkspaceSaveResult({
  workspaceId,
  madeDefault,
  onDone,
}: {
  readonly workspaceId: string;
  readonly madeDefault: boolean;
  readonly onDone: () => void;
}): React.ReactElement {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // Let the dialog's queued opening autofocus run before focusing the result.
    const frame = requestAnimationFrame(() => heading.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <section className="grid gap-4" aria-label="Provider saved">
      <div className="grid gap-2">
        <h3
          ref={heading}
          tabIndex={-1}
          className="text-base font-semibold text-cyan-50"
        >
          {madeDefault ? "Workspace default saved" : "Provider saved"}
        </h3>
        <p className="text-sm leading-6 text-slate-300">
          {madeDefault
            ? "Repositories without a provider of their own now inherit this choice."
            : "Choose this provider from a repository's setup when you want to use it."}{" "}
          Each repository still needs its workflow and connection ready before
          reviews can run.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <LinkButton
          href={dashboardSectionHref("repositories", workspaceId)}
          size="sm"
          onClick={refreshCurrentSetupPage}
        >
          Finish repository setup
        </LinkButton>
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Done
        </Button>
      </div>
    </section>
  );
}

/** A return to the current repository must also close the modal and reread setup. */
export function refreshCurrentSetupPage(
  event: MouseEvent<HTMLAnchorElement>,
): void {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return;
  const target = new URL(event.currentTarget.href);
  if (
    target.origin === window.location.origin &&
    target.pathname === window.location.pathname &&
    target.search === window.location.search
  ) {
    event.preventDefault();
    window.location.reload();
  }
}

export function AssignmentResults({
  results,
  deliveryResults,
  onDone,
  onRetry,
}: {
  readonly results: readonly ProviderSetupAssignmentResult[];
  readonly deliveryResults: readonly ProviderApiKeyRepositoryResult[];
  readonly onDone: () => void;
  readonly onRetry?: (() => void) | undefined;
}): React.ReactElement {
  const applied = results.filter((result) => result.status === "applied");
  return (
    <div className="grid gap-4">
      <p role="status" className="text-sm text-slate-200">
        {applied.length === results.length
          ? results.length === 1
            ? "The provider is set for the repository."
            : `The provider is set for all ${results.length} repositories.`
          : `The provider is set for ${applied.length} of ${repositoryCountLabel(results.length)}.`}{" "}
        {deliveryResults.length > 0
          ? "The API key was installed before these provider settings were assigned. Finish each repository's workflow setup before running reviews."
          : "Repositories that need a secret or key show it as their next setup step."}
      </p>
      {deliveryResults.length > 0 ? (
        <ManagedKeyResults results={deliveryResults} />
      ) : null}
      <ul className="grid divide-y divide-cyan-200/10 border-y border-cyan-200/10">
        {results.map((result) => (
          <li
            key={result.repositoryId}
            className="flex flex-wrap items-start justify-between gap-2 py-2.5 text-sm"
          >
            <span className="min-w-0 break-words font-semibold text-cyan-50">
              {result.fullName || result.repositoryId}
            </span>
            <span className="flex flex-wrap items-center gap-2">
              <Badge
                size="xs"
                tone={
                  result.status === "applied"
                    ? "success"
                    : result.status === "denied"
                      ? "warning"
                      : "danger"
                }
              >
                {result.status === "applied"
                  ? "Set"
                  : result.status === "denied"
                    ? "Not allowed"
                    : result.status === "conflict"
                      ? "Changed meanwhile"
                      : "Failed"}
              </Badge>
            </span>
            {result.status !== "applied" ? (
              <span className="w-full text-xs leading-5 text-slate-400">
                {assignmentText(result)}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap justify-end gap-2">
        {onRetry && applied.length < results.length ? (
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            Retry unsuccessful repositories ({results.length - applied.length})
          </Button>
        ) : null}
        <Button type="button" size="sm" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}
