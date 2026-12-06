"use client";

import { Button, Checkbox } from "@reviewrouter/ui";
import type { ReviewSkillsValue } from "../../application/contracts";
import {
  skillCellClass,
  skillMobileLabelClass,
  skillResponsiveCellClass,
} from "./review-skills-ui";
import {
  SkillBindingPaths,
  skillScopeSummary,
  type SkillBindingPathsDraft,
} from "./repository-skill-settings";

export function RepositorySkillAssignmentTable({
  rows,
  repositoryIds,
  assignedOnly,
  removalOnly,
  mode,
  selected,
  controlsLocked,
  workspaceId,
  viewerId,
  pathDrafts,
  toggle,
  submit,
  updatePathDraft,
  updateNestedPending,
  acknowledgePathDraft,
}: {
  readonly rows: ReviewSkillsValue<"listAssignmentChoices">["items"];
  readonly repositoryIds: readonly string[];
  readonly assignedOnly: boolean;
  readonly removalOnly: boolean;
  readonly mode: "add" | "remove";
  readonly selected: ReadonlySet<string>;
  readonly controlsLocked: boolean;
  readonly workspaceId: string;
  readonly viewerId: string;
  readonly pathDrafts: ReadonlyMap<string, SkillBindingPathsDraft>;
  readonly toggle: (id: string) => void;
  readonly submit: (
    skillIds: readonly string[],
    operation: "add" | "remove",
  ) => void;
  readonly updatePathDraft: (
    skillId: string,
    draft: SkillBindingPathsDraft,
  ) => void;
  readonly updateNestedPending: (key: string, pending: boolean) => void;
  readonly acknowledgePathDraft: (
    skillId: string,
    acknowledged: SkillBindingPathsDraft,
  ) => Promise<void>;
}) {
  return (
    <div className="overflow-x-auto">
      <table
        role="table"
        className="block w-full border-collapse lg:table lg:min-w-[36rem]"
      >
        <caption className="sr-only">
          Skill operation choices; assigned counts cover all{" "}
          {repositoryIds.length} selected repositories.
        </caption>
        <thead role="rowgroup" className="hidden lg:table-header-group">
          <tr
            role="row"
            className="border-b border-cyan-200/20 text-slate-400"
          >
            {!assignedOnly ? (
              <th
                role="columnheader"
                scope="col"
                className={skillCellClass}
              >
                Select
              </th>
            ) : null}
            <th
              role="columnheader"
              scope="col"
              className={skillCellClass}
            >
              Name and description
            </th>
            <th
              role="columnheader"
              scope="col"
              className={skillCellClass}
            >
              Author / source
            </th>
            <th
              role="columnheader"
              scope="col"
              className={skillCellClass}
            >
              {assignedOnly ? "Actions" : "Assigned"}
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup" className="block lg:table-row-group">
          {rows.map((row) => (
            <tr
              role="row"
              key={row.skillId}
              className="grid grid-cols-2 gap-x-4 border-b border-cyan-200/15 py-3 lg:table-row lg:border-cyan-200/10 lg:py-0"
            >
              {!assignedOnly ? (
                <td
                  role="cell"
                  className={`${skillResponsiveCellClass} col-span-2`}
                >
                  <span className={skillMobileLabelClass}>Select</span>
                  <Checkbox
                    aria-label={`Select skill ${row.name}${row.available ? "" : ` ${row.skillId}`}`}
                    checked={selected.has(row.skillId)}
                    disabled={
                      controlsLocked ||
                      (mode === "add" &&
                        !row.available &&
                        !selected.has(row.skillId)) ||
                      (mode === "remove" &&
                        row.assignedCount === 0 &&
                        !selected.has(row.skillId))
                    }
                    onChange={() => toggle(row.skillId)}
                  />
                </td>
              ) : null}
              <td
                role="cell"
                className={`${skillResponsiveCellClass} col-span-2`}
              >
                <p className="break-words font-semibold text-cyan-50">
                  {row.name}
                </p>
                {!row.available ? (
                  <code className="mt-1 block break-all text-xs text-slate-500">
                    {row.skillId}
                  </code>
                ) : null}
                <p className="mt-1 max-w-sm break-words text-slate-400">
                  {row.available
                    ? row.description
                    : "Unavailable — remove assignments to allow new reviews."}
                </p>
                {assignedOnly &&
                !removalOnly &&
                row.available &&
                row.bindings[0] ? (
                  <>
                    <p className="my-2 break-words text-xs text-slate-400">
                      Applies to:{" "}
                      {skillScopeSummary(row.bindings[0].scope)}
                    </p>
                    <SkillBindingPaths
                      key={row.skillId}
                      workspaceId={workspaceId}
                      viewerId={viewerId}
                      repositoryId={repositoryIds[0]!}
                      binding={row.bindings[0]}
                      {...(pathDrafts.has(row.skillId)
                        ? { draft: pathDrafts.get(row.skillId)! }
                        : {})}
                      locked={controlsLocked}
                      onDraftChange={updatePathDraft}
                      onPendingChange={updateNestedPending}
                      onSaved={acknowledgePathDraft}
                    />
                  </>
                ) : null}
              </td>
              <td
                role="cell"
                className={`${skillResponsiveCellClass} break-words text-slate-400`}
              >
                <span className={skillMobileLabelClass}>
                  Author / source
                </span>
                {row.authorName ?? "—"}
                <br />
                {row.sourceWorkspaceName ?? "Unavailable source"}
              </td>
              <td
                role="cell"
                className={`${skillResponsiveCellClass} text-cyan-100`}
              >
                <span className={skillMobileLabelClass}>
                  {assignedOnly ? "Actions" : "Assigned"}
                </span>
                {assignedOnly ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Remove skill ${row.name}${row.available ? "" : ` ${row.skillId}`}`}
                    disabled={controlsLocked}
                    onClick={() => submit([row.skillId], "remove")}
                  >
                    Remove
                  </Button>
                ) : (
                  `${row.assignedCount}/${row.repositoryCount}`
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
