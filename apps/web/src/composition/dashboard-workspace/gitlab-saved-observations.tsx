"use client";

import { useQuery } from "@tanstack/react-query";
import { Button } from "@reviewrouter/ui";

import { readSavedGitLabObservations } from "../../features/source-connections/ui";

export function GitLabSavedObservations({
  workspaceId,
  repositoryId,
}: {
  workspaceId: string;
  repositoryId: string;
}) {
  const query = useQuery({
    queryKey: ["gitlab-saved-observations", workspaceId, repositoryId] as const,
    queryFn: () => readSavedGitLabObservations(workspaceId, repositoryId),
    enabled: false,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  return (
    <section className="space-y-2">
      <Button
        size="sm"
        variant="outline"
        onClick={() => void query.refetch()}
        disabled={query.isFetching}
      >
        {query.isFetching
          ? "Checking access…"
          : "Show saved reviewer observations"}
      </Button>
      {query.isError || (query.data && !query.data.available) ? (
        <p>
          Saved observations are unavailable for this run, have expired, or your
          GitLab access has changed.
        </p>
      ) : null}
      {query.data?.available && !query.isError && !query.isFetching ? (
        <div className="space-y-3">
          <p>
            These are saved observations from individual reviewers for merge
            request !{query.data.mergeRequestNumber}. They may not have been
            verified or published as a final review.
          </p>
          {query.data.findings.length === 0 ? (
            <p>The saved observations contain no findings.</p>
          ) : (
            query.data.findings.map((finding, index) => (
              <article
                key={index}
                className="space-y-1 border-t border-slate-700 pt-3"
              >
                <p className="font-semibold">{finding.title}</p>
                <p>
                  {finding.severity} · {finding.category}
                  {finding.path
                    ? ` · ${finding.path}${finding.startLine ? `:${finding.startLine}${finding.endLine && finding.endLine !== finding.startLine ? `–${finding.endLine}` : ""}` : ""}`
                    : ""}
                </p>
                <p className="whitespace-pre-wrap">{finding.message}</p>
                {finding.evidence.map((item, i) => (
                  <p key={i} className="whitespace-pre-wrap">
                    {item}
                  </p>
                ))}
                {finding.suggestion ? (
                  <pre className="overflow-x-auto whitespace-pre-wrap">
                    {finding.suggestion}
                  </pre>
                ) : null}
              </article>
            ))
          )}
        </div>
      ) : null}
    </section>
  );
}
