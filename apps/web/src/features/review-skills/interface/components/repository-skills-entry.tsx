"use client";

import { useState } from "react";
import { Button } from "@reviewrouter/ui";
import { loadReviewSkillsClientContext } from "../../adapters/actions/review-skills-actions";
import { useRepositorySelection } from "../../../repository/ui";
import { SkillsError } from "./review-skills-ui";
import {
  RepositorySkillsOperation,
  type CapturedSelection,
} from "./repository-skills-dialog";

export function RepositorySkillsDialog({
  workspaceId,
}: {
  readonly workspaceId: string;
}) {
  const selection = useRepositorySelection();
  const [captured, setCaptured] = useState<CapturedSelection | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<unknown>(null);
  async function open() {
    if (!selection?.ids.length) return;
    const repositoryIds = [...selection.ids];
    setOpening(true);
    setError(null);
    try {
      const context = await loadReviewSkillsClientContext(workspaceId);
      setCaptured({ ...context, repositoryIds });
    } catch (cause) {
      setError(cause);
    } finally {
      setOpening(false);
    }
  }
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!selection?.ids.length || selection.locked || opening}
        onClick={() => {
          void open();
        }}
      >
        {opening ? "Opening…" : "Manage skills"}
        {selection?.ids.length ? ` (${selection.ids.length})` : ""}
      </Button>
      <SkillsError error={error} />
      {captured ? (
        <RepositorySkillsOperation
          key={`${workspaceId}:${captured.repositoryIds.join(",")}`}
          workspaceId={workspaceId}
          {...captured}
          onClose={() => setCaptured(null)}
        />
      ) : null}
    </>
  );
}
