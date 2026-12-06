import type { PrMonitorScope } from "./access";

/** Read only committed signed delivery identity for this installation and immutable repository. */
export async function readPrMonitorRevision(
  scope: PrMonitorScope,
  signal?: AbortSignal,
): Promise<string | null> {
  signal?.throwIfAborted();
  const row = await scope.prisma.gitHubWebhookDelivery.findFirst({
    where: {
      installationId: scope.repository.installation.githubInstallationId,
      status: "processed",
      payloadHash: { not: null },
      eventName: {
        in: [
          "pull_request",
          "push",
          "repository",
          "check_run",
          "check_suite",
          "status",
          "workflow_run",
          "workflow_job",
          "pull_request_review",
        ],
      },
      normalizedEvent: {
        path: ["repositoryId"],
        equals: scope.repository.githubRepositoryId.toString(),
      },
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    select: { id: true, updatedAt: true },
  });
  signal?.throwIfAborted();
  return row === null ? null : `${row.updatedAt.toISOString()}:${row.id}`;
}
