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

  const current = root.get("include", true);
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

  const items = isEmptyInclude
    ? []
    : isSeq(current)
      ? current.items
      : [current];
  if (items.some((item) => isOurs(item, ours))) {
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
  const plain = (item as { toJSON?: () => unknown } | null)?.toJSON?.() ?? item;
  if (typeof plain !== "object" || plain === null) return false;
  const record = plain as Record<string, unknown>;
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
