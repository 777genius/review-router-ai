import {
  isMap,
  isScalar,
  parseAllDocuments,
  type Document,
  type YAMLMap,
} from "yaml";
import { renderGitLabProtectedReviewCiConfig } from "../../domain/gitlab-protected-review-config";

const options = { version: "1.1", uniqueKeys: false } as const;
const printOptions = { lineWidth: 0, flowCollectionPadding: false } as const;
const jobName = "reviewrouter:protected-review";

/** Prepare a reviewable root-file change; effective CI still requires provider attestation. */
export function mergeGitLabProtectedReviewCi(input: {
  readonly existingContent: string;
  readonly runtimeImage: string;
}): { readonly content: string; readonly changed: boolean } {
  const desired = parseAllDocuments(
    renderGitLabProtectedReviewCiConfig({ runtimeImage: input.runtimeImage }),
    options,
  );
  const text = input.existingContent.replace(/^\uFEFF/u, "");
  const existing = parseAllDocuments(text, options);
  if (
    existing.length > 2 ||
    existing.some((document) => document.errors.length)
  )
    fail();
  const header = existing.length === 2 ? existing[0]! : desired[0]!;
  const body = existing.length === 2 ? existing[1]! : existing[0];
  if (!body || body.contents === null) {
    if (text.trim()) fail();
    return {
      content: renderGitLabProtectedReviewCiConfig({
        runtimeImage: input.runtimeImage,
      }),
      changed: true,
    };
  }
  if (!isMap(header.contents) || !isMap(body.contents)) fail();
  const headerRoot = header.contents as YAMLMap;
  const bodyRoot = body.contents as YAMLMap;
  assertUnique(headerRoot);
  assertUnique(bodyRoot);
  if (existing.length === 1 && bodyRoot.has("spec")) fail();
  if (
    existing.length === 2 &&
    (headerRoot.items.length !== 1 || !headerRoot.has("spec"))
  )
    fail();
  const spec = headerRoot.get("spec", true);
  if (!isMap(spec)) fail();
  assertUnique(spec as YAMLMap);
  let originalHeader: { spec?: { inputs?: unknown } };
  try {
    originalHeader = header.toJS({
      maxAliasCount: 100,
    }) as typeof originalHeader;
  } catch {
    fail();
  }
  if (!(spec as YAMLMap).has("inputs") && originalHeader!.spec?.inputs != null)
    fail();
  let inputs = (spec as YAMLMap).get("inputs", true);
  if (inputs == null) {
    (spec as YAMLMap).set("inputs", header.createNode({}));
    inputs = (spec as YAMLMap).get("inputs", true);
  }
  if (!isMap(inputs)) fail();
  assertUnique(inputs as YAMLMap);

  const desiredHeader = desired[0]!.toJS() as {
    spec: { inputs: Record<string, unknown> };
  };
  const desiredBody = desired[1]!.toJS() as Record<string, unknown>;
  let effectiveHeader: { spec?: { inputs?: Record<string, unknown> } };
  let effectiveBody: Record<string, unknown>;
  try {
    effectiveHeader = header.toJS({
      maxAliasCount: 100,
    }) as typeof effectiveHeader;
    effectiveBody = body.toJS({ maxAliasCount: 100 }) as typeof effectiveBody;
  } catch {
    fail();
  }
  if (
    !effectiveHeader!.spec ||
    !effectiveHeader!.spec.inputs ||
    !effectiveBody! ||
    typeof effectiveBody! !== "object"
  )
    fail();
  const effectiveInputs = effectiveHeader!.spec!.inputs!;
  if (Object.keys(effectiveInputs).length > 20) fail();
  // A legacy MR-event job or include could expose its unprotected credential.
  if (
    "reviewrouter:review" in effectiveBody! ||
    hasLegacyReviewRouterInclude(effectiveBody!.include)
  )
    fail();
  let changed = existing.length !== 2;
  for (const [name, value] of Object.entries(desiredHeader.spec.inputs)) {
    const own = (inputs as YAMLMap).has(name);
    const inherited = Object.hasOwn(effectiveInputs, name);
    if (
      inherited &&
      (!own || canonical(effectiveInputs[name]) !== canonical(value))
    )
      fail();
    if (!inherited) {
      (inputs as YAMLMap).set(name, header.createNode(value));
      changed = true;
    }
  }
  if (
    Object.keys(effectiveInputs).length +
      Object.keys(desiredHeader.spec.inputs).filter(
        (name) => !Object.hasOwn(effectiveInputs, name),
      ).length >
    20
  )
    fail();
  const ownJob = bodyRoot.has(jobName);
  if (Object.hasOwn(effectiveBody!, jobName)) {
    if (
      !ownJob ||
      canonical(effectiveBody![jobName]) !== canonical(desiredBody[jobName])
    )
      fail();
  } else {
    bodyRoot.set(jobName, body.createNode(desiredBody[jobName]));
    changed = true;
  }
  if (!changed) return { content: text, changed: false };
  body.directives.docStart = true;
  return { content: print(header) + print(body), changed: true };
}

function print(document: Document.Parsed): string {
  return document.toString(printOptions);
}
function fail(): never {
  throw new Error("gitlab_protected_ci_merge_conflict");
}
function assertUnique(map: YAMLMap): void {
  const keys = new Set<string>();
  for (const pair of map.items) {
    const value = isScalar(pair.key) ? pair.key.value : pair.key;
    if (typeof value !== "string" || keys.has(value)) fail();
    keys.add(value);
  }
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "undefined";
}
function hasLegacyReviewRouterInclude(value: unknown): boolean {
  const items = Array.isArray(value) ? value : [value];
  return items.some((item) => {
    if (typeof item === "string")
      return /(^|\/)reviewrouter\.yml(?:$|[?#])/iu.test(item);
    if (!item || typeof item !== "object") return false;
    const entry = item as Record<string, unknown>;
    return [
      entry.remote,
      ...(Array.isArray(entry.file) ? entry.file : [entry.file]),
    ].some(
      (field) =>
        typeof field === "string" &&
        /(^|\/)reviewrouter\.yml(?:$|[?#])/iu.test(field),
    );
  });
}
