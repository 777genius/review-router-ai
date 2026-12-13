import {
  isMap,
  isScalar,
  isSeq,
  parseAllDocuments,
  parseDocument,
  type Document,
  type YAMLMap,
} from "yaml";

export type GitLabCiIncludeMerge = {
  readonly content: string;
  readonly changed: boolean;
};

// GitLab reads the file with a YAML 1.1 loader (Psych): octal `0777`, merge keys
// and repeated keys behave that way, so the file is parsed and written back with
// the same rules and without re-wrapping the project's own lines.
const parseOptions = { version: "1.1", uniqueKeys: false } as const;
const printOptions = { lineWidth: 0, flowCollectionPadding: false } as const;

/**
 * Adds the ReviewRouter include to a project's own `.gitlab-ci.yml` without
 * dropping anything the project already includes. A second top-level `include:`
 * key would silently replace the first one, so the file is parsed as YAML and
 * the item is appended to the existing list instead.
 */
export function mergeReviewRouterInclude(
  existingContent: string,
  includeContent: string,
): GitLabCiIncludeMerge {
  const merged = mergeInclude(existingContent, includeContent);
  return ensureRootReviewRules(merged, includeContent);
}

function mergeInclude(
  existingContent: string,
  includeContent: string,
): GitLabCiIncludeMerge {
  const ours = readIncludeItem(includeContent);
  const text = stripBom(existingContent);
  const documents = parseAllDocuments(text, parseOptions);
  const document = documents[documents.length - 1];
  const error = documents.flatMap((entry) => entry.errors)[0];
  if (error) throw unparseable(error.message);
  if (!document) return appendBlock(text, includeContent);

  const root = document.contents;
  if (root !== null && !isMap(root)) {
    throw unparseable("the file is not a YAML mapping");
  }
  if (!root) return appendBlock(text, includeContent);
  if (root.items.filter((pair) => keyIs(pair.key, "include")).length > 1) {
    throw unparseable("the file has more than one top-level include key");
  }

  let effective: { include?: unknown } | null;
  try {
    effective = document.toJS() as { include?: unknown } | null;
  } catch (error) {
    throw unparseable(error instanceof Error ? error.message : String(error));
  }
  const current = root.get("include", true);
  if (!root.has("include") && effective?.include != null) {
    throw unparseable("the file inherits a top-level include through a YAML merge");
  }
  const isEmptyInclude =
    current === undefined ||
    current === null ||
    (isScalar(current) && current.value === null);
  if (isEmptyInclude && !root.has("include")) {
    // No include yet: append our block as text so the file's own formatting and
    // comments stay byte-for-byte.
    return appendBlock(text, includeContent);
  }
  if (documents.length > 1) {
    throw unparseable("the file has several YAML documents and an include");
  }

  const included = effective?.include;
  const items = Array.isArray(included) ? included : [included];
  const matching = items.filter((item) => isOurs(item, ours));
  if (matching.length > 0) {
    if (
      matching.some((item) => {
        const record = item as Record<string, unknown>;
        return (
          record.ref !== ours.raw.ref ||
          Object.keys(record).some(
            (key) => key !== "project" && key !== "file" && key !== "ref",
          )
        );
      })
    ) {
      throw unparseable("the existing ReviewRouter include has a conflicting ref or options");
    }
    return { content: text, changed: false };
  }

  if (isSeq(current)) {
    current.add(document.createNode(ours.raw));
  } else {
    (root as YAMLMap).set(
      "include",
      document.createNode(isEmptyInclude ? [ours.raw] : [current, ours.raw]),
    );
  }
  return { content: printDocument(document), changed: true };
}

function ensureRootReviewRules(
  merged: GitLabCiIncludeMerge,
  includeContent: string,
): GitLabCiIncludeMerge {
  const desired = parseDocument(includeContent, parseOptions).toJS() as
    | Record<string, unknown>
    | null;
  const job = desired?.["reviewrouter:review"];
  if (!job) return merged;
  const documents = parseAllDocuments(merged.content, parseOptions);
  const document = documents[documents.length - 1];
  const root = document?.contents;
  if (
    !document ||
    !isMap(root) ||
    documents.some((entry) => entry.errors.length)
  )
    throw unparseable("cannot inspect the ReviewRouter job");
  if (
    root.items.filter((pair) => keyIs(pair.key, "reviewrouter:review")).length >
    1
  )
    throw unparseable("the file has multiple ReviewRouter jobs");
  let effective: Record<string, unknown> | null;
  try {
    effective = document.toJS() as Record<string, unknown> | null;
  } catch {
    throw unparseable("cannot inspect the ReviewRouter job");
  }
  const existing = effective?.["reviewrouter:review"];
  if (existing !== undefined) {
    if (
      !root.has("reviewrouter:review") ||
      JSON.stringify(existing) !== JSON.stringify(job)
    )
      throw unparseable(
        "the existing ReviewRouter job has conflicting settings",
      );
    return merged;
  }
  const offset = includeContent.indexOf("\nreviewrouter:review:\n");
  if (offset < 0) throw unparseable("the ReviewRouter job is invalid");
  const result = appendBlock(merged.content, includeContent.slice(offset + 1));
  return { content: result.content, changed: true };
}

function printDocument(document: Document.Parsed): string {
  return document.toString(printOptions);
}

function appendBlock(
  text: string,
  includeContent: string,
): GitLabCiIncludeMerge {
  const base = text.endsWith("\n") || text === "" ? text : `${text}\n`;
  return {
    content: `${base}${base === "" ? "" : "\n"}# ReviewRouter\n${includeContent}`,
    changed: true,
  };
}

function keyIs(key: unknown, name: string): boolean {
  return (isScalar(key) ? key.value : key) === name;
}

function isOurs(
  item: unknown,
  ours: { readonly project: string; readonly file: string },
): boolean {
  if (typeof item !== "object" || item === null) return false;
  const record = item as Record<string, unknown>;
  const files = Array.isArray(record.file) ? record.file : [record.file];
  const normalize = (value: unknown) =>
    typeof value === "string" ? value.replace(/^\/+/, "") : value;
  return (
    typeof record.project === "string" &&
    record.project.toLowerCase() === ours.project.toLowerCase() &&
    files.some((file) => normalize(file) === normalize(ours.file))
  );
}

function unparseable(message: string): Error {
  return new Error(`gitlab_ci_unparseable: ${message.split("\n")[0]}`);
}

function readIncludeItem(includeContent: string): {
  readonly project: string;
  readonly file: string;
  readonly raw: Record<string, unknown>;
} {
  const parsed = parseDocument(includeContent).toJS() as {
    include?: readonly Record<string, unknown>[];
  } | null;
  const item = parsed?.include?.[0];
  if (
    !item ||
    typeof item.project !== "string" ||
    typeof item.file !== "string"
  ) {
    throw new Error("gitlab_setup_include_invalid");
  }
  return { project: item.project, file: item.file, raw: item };
}

function stripBom(value: string): string {
  return value.charCodeAt(0) === 0xfeff ? value.slice(1) : value;
}
