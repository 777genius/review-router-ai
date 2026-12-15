import { createHash } from "node:crypto";

type ReviewFindingLocation = {
  readonly filePath: string;
  readonly oldLine?: number | undefined;
  readonly newLine?: number | undefined;
};

export type GitLabDiff = {
  readonly old_path: string;
  readonly new_path: string;
  readonly diff?: string | undefined;
  readonly collapsed?: boolean | undefined;
  readonly too_large?: boolean | undefined;
};

export type GitLabDiffPosition = {
  readonly oldPath: string;
  readonly newPath: string;
  readonly oldLine?: number | undefined;
  readonly newLine?: number | undefined;
};

export function findLocationInUnifiedDiff(input: {
  readonly diff: string;
  readonly location: ReviewFindingLocation;
}): {
  readonly oldLine?: number | undefined;
  readonly newLine?: number | undefined;
  readonly codeOldLine: number;
  readonly codeNewLine: number;
  readonly hunkIndex: number;
  readonly type: "old" | "new" | "context";
} | null {
  let insideHunk = false;
  let oldLine = 0;
  let newLine = 0;
  let hunkIndex = -1;
  for (const line of input.diff.split("\n")) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      insideHunk = true;
      hunkIndex += 1;
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      continue;
    }
    if (!insideHunk || line.startsWith("\\ No newline")) {
      continue;
    }
    // File headers precede hunks. Within a hunk, `+++value` is an
    // added source line beginning with `++`, not a file header.
    if (line.startsWith("+")) {
      if (
        input.location.newLine === newLine &&
        input.location.oldLine === undefined
      ) {
        return {
          newLine,
          codeOldLine: oldLine,
          codeNewLine: newLine,
          hunkIndex,
          type: "new",
        };
      }
      newLine += 1;
      continue;
    }
    if (line.startsWith("-")) {
      if (
        input.location.oldLine === oldLine &&
        input.location.newLine === undefined
      ) {
        return {
          oldLine,
          codeOldLine: oldLine,
          codeNewLine: newLine,
          hunkIndex,
          type: "old",
        };
      }
      oldLine += 1;
      continue;
    }
    if (!line.startsWith(" ")) {
      // Do not invent a position from a trailing empty line or malformed diff.
      return null;
    }
    if (
      contextLineMatchesLocation({ location: input.location, oldLine, newLine })
    ) {
      return {
        oldLine,
        newLine,
        codeOldLine: oldLine,
        codeNewLine: newLine,
        hunkIndex,
        type: "context",
      };
    }
    oldLine += 1;
    newLine += 1;
  }
  return null;
}

/** Resolve a V2 new-side range only against lines present in one GitLab diff hunk. */
export function mapGitLabReviewCommentPosition(input: {
  readonly path: string;
  readonly line: number;
  readonly startLine: number | null;
  readonly diffs: readonly GitLabDiff[];
}):
  | (GitLabDiffPosition & {
      readonly lineRange?: {
        readonly start: GitLabLineRangeEndpoint;
        readonly end: GitLabLineRangeEndpoint;
      };
    })
  | null {
  if (
    !input.path ||
    !Number.isSafeInteger(input.line) ||
    input.line < 1 ||
    (input.startLine !== null &&
      (!Number.isSafeInteger(input.startLine) ||
        input.startLine < 1 ||
        input.startLine > input.line))
  )
    return null;
  const matches = input.diffs.filter(
    (diff) =>
      !diff.collapsed &&
      !diff.too_large &&
      !!diff.diff &&
      diff.new_path === input.path,
  );
  if (matches.length !== 1) return null;
  const diff = matches[0]!;
  const end = findLocationInUnifiedDiff({
    diff: diff.diff!,
    location: { filePath: input.path, newLine: input.line },
  });
  if (!end) return null;
  const result: GitLabDiffPosition = {
    oldPath: diff.old_path,
    newPath: diff.new_path,
    ...(end.oldLine === undefined ? {} : { oldLine: end.oldLine }),
    ...(end.newLine === undefined ? {} : { newLine: end.newLine }),
  };
  if (input.startLine === null || input.startLine === input.line) return result;
  const start = findLocationInUnifiedDiff({
    diff: diff.diff!,
    location: { filePath: input.path, newLine: input.startLine },
  });
  if (!start || start.hunkIndex !== end.hunkIndex) return null;
  const pathHash = createHash("sha1").update(input.path, "utf8").digest("hex");
  const endpoint = (
    position: NonNullable<typeof start>,
  ): GitLabLineRangeEndpoint => ({
    line_code: `${pathHash}_${position.codeOldLine}_${position.codeNewLine}`,
    ...(position.type === "context" ? {} : { type: position.type }),
    ...(position.oldLine === undefined ? {} : { old_line: position.oldLine }),
    ...(position.newLine === undefined ? {} : { new_line: position.newLine }),
  });
  return {
    ...result,
    lineRange: { start: endpoint(start), end: endpoint(end) },
  };
}

type GitLabLineRangeEndpoint = {
  readonly line_code: string;
  readonly type?: "old" | "new";
  readonly old_line?: number;
  readonly new_line?: number;
};

function contextLineMatchesLocation(input: {
  readonly location: ReviewFindingLocation;
  readonly oldLine: number;
  readonly newLine: number;
}): boolean {
  if (
    input.location.oldLine !== undefined &&
    input.location.newLine !== undefined
  ) {
    return (
      input.location.oldLine === input.oldLine &&
      input.location.newLine === input.newLine
    );
  }
  if (input.location.oldLine !== undefined) {
    return input.location.oldLine === input.oldLine;
  }
  return input.location.newLine === input.newLine;
}
