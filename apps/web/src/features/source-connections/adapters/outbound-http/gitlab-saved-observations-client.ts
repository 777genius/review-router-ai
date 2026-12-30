export type SavedGitLabFinding = {
  title: string;
  message: string;
  suggestion: string | null;
  path: string | null;
  startLine: number | null;
  endLine: number | null;
  severity: string;
  category: string;
  evidence: string[];
};

export type SavedGitLabObservations =
  | { available: false }
  | {
      available: true;
      mergeRequestNumber: number;
      findings: SavedGitLabFinding[];
    };

export async function readSavedGitLabObservations(
  workspaceId: string,
  repositoryId: string,
): Promise<SavedGitLabObservations> {
  const response = await fetch("/api/dashboard/gitlab/saved-observations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workspaceId, repositoryId }),
  });
  if (!response.ok) throw new Error("saved_observations_unavailable");
  return response.json() as Promise<SavedGitLabObservations>;
}
