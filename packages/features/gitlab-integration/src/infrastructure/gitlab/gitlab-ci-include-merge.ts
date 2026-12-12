import { isMap, isSeq, parseDocument, YAMLMap, YAMLSeq } from "yaml";

export type GitLabCiIncludeMerge = {
  readonly content: string;
  readonly changed: boolean;
};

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
  const document = parseDocument(text, { uniqueKeys: true });
  if (document.errors.length > 0) {
    throw new Error(
      `gitlab_ci_unparseable: ${document.errors[0]?.message ?? "invalid YAML"}`,
    );
  }

  const root = document.contents;
  if (root !== null && !isMap(root)) {
    throw new Error("gitlab_ci_unparseable: the file is not a YAML mapping");
  }

  const current = root?.get("include", true);
  if (current === undefined || current === null) {
    // No include yet: append our block as text so the file's own formatting and
    // comments stay byte-for-byte.
    const base = text.endsWith("\n") || text === "" ? text : `${text}\n`;
    return {
      content: `${base}${base === "" ? "" : "\n"}# ReviewRouter\n${includeContent}`,
      changed: true,
    };
  }

  const items = isSeq(current) ? current.items : [current];
  const alreadyIncluded = items.some((item) => {
    const plain = (item as { toJSON?: () => unknown }).toJSON?.() ?? item;
    return (
      typeof plain === "object" &&
      plain !== null &&
      (plain as Record<string, unknown>).project === ours.project &&
      (plain as Record<string, unknown>).file === ours.file
    );
  });
  if (alreadyIncluded) return { content: text, changed: false };

  const list =
    current instanceof YAMLSeq ? current : document.createNode([current]);
  if (!(current instanceof YAMLSeq)) {
    (root as YAMLMap).set("include", list);
  }
  (list as YAMLSeq).add(document.createNode(ours.raw));
  return { content: document.toString(), changed: true };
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
