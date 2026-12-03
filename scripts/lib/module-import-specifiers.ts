import { parseSync } from "oxc-parser";

export type SyntaxNode = Readonly<{ type: string; [key: string]: unknown }>;
export type ParsedSource = Readonly<{
  root: SyntaxNode;
  errors: readonly string[];
  comments: readonly Readonly<{ start: number; end: number }>[];
  source: string;
}>;

export function isSyntaxNode(value: unknown): value is SyntaxNode {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof (value as { type?: unknown }).type === "string"
  );
}

/**
 * Parse TypeScript syntax without initializing the removed TS6 compiler API.
 * Effective typechecking stays with the native TypeScript >=7 compiler.
 */
export function parseSourceAst(filename: string, source: string): ParsedSource {
  const result = parseSync(filename, source, { preserveParens: true });
  return {
    root: result.program as unknown as SyntaxNode,
    errors: result.errors.map((error) => error.message),
    comments: result.comments,
    source,
  };
}

export function walkSourceAst(
  root: SyntaxNode,
  visitor: (node: SyntaxNode, parent: SyntaxNode | null) => void,
): void {
  const visited = new WeakSet<object>();
  const walk = (node: SyntaxNode, parent: SyntaxNode | null): void => {
    if (visited.has(node)) return;
    visited.add(node);
    visitor(node, parent);
    for (const [key, value] of Object.entries(node)) {
      if (key === "parent" || key === "comments" || key === "tokens") continue;
      if (isSyntaxNode(value)) {
        walk(value, node);
      } else if (Array.isArray(value)) {
        for (const child of value) if (isSyntaxNode(child)) walk(child, node);
      }
    }
  };
  walk(root, null);
}

export const computedModuleImport = "computed module import";

function moduleString(node: unknown): string {
  if (!isSyntaxNode(node)) return computedModuleImport;
  if (
    (node.type === "Literal" || node.type === "StringLiteral") &&
    typeof node.value === "string"
  )
    return node.value;
  if (node.type === "TSLiteralType") return moduleString(node.literal);
  if (
    node.type === "TemplateLiteral" &&
    Array.isArray(node.expressions) &&
    node.expressions.length === 0 &&
    Array.isArray(node.quasis)
  ) {
    const first: unknown = node.quasis[0];
    if (
      isSyntaxNode(first) &&
      first.value !== null &&
      typeof first.value === "object"
    ) {
      const cooked = (first.value as { cooked?: unknown }).cooked;
      if (typeof cooked === "string") return cooked;
    }
  }
  return computedModuleImport;
}

export type ModuleImportRecord = Readonly<{
  specifier: string;
  /** Erased before execution: `import type`, all-`type` specifiers, `import("x").T`. */
  typeOnly: boolean;
  /** `export ... from` forms. */
  reexport: boolean;
  /** `import()` and `require()`. */
  dynamic: boolean;
  line: number;
}>;

// Callers walk one source node by node; reuse the index of the last source.
let indexedSource: string | undefined;
let indexedStarts: readonly number[] = [0];

function lineStarts(source: string): readonly number[] {
  if (source === indexedSource) return indexedStarts;
  const starts = [0];
  for (let index = 0; index < source.length; index += 1)
    if (source.charCodeAt(index) === 10) starts.push(index + 1);
  indexedSource = source;
  indexedStarts = starts;
  return starts;
}

function lineAt(starts: readonly number[], offset: unknown): number {
  if (typeof offset !== "number") return 0;
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((starts[middle] ?? 0) <= offset) low = middle;
    else high = middle - 1;
  }
  return low + 1;
}

function everySpecifier(node: SyntaxNode, kindKey: string): boolean {
  const specifiers = Array.isArray(node.specifiers) ? node.specifiers : [];
  return (
    specifiers.length > 0 &&
    specifiers.every(
      (specifier) => isSyntaxNode(specifier) && specifier[kindKey] === "type",
    )
  );
}

/**
 * Every module reference with its load-time meaning. Type-only references are
 * kept (dependency graphs count them) but marked, so load-time and client
 * bundle closures can skip them. Unknown targets and malformed sources yield
 * the computed marker so that allowlist policies keep denying them.
 */
export function collectModuleImportRecords(
  parsed: ParsedSource,
): readonly ModuleImportRecord[] {
  const records: ModuleImportRecord[] = [];
  const starts = lineStarts(parsed.source);
  const add = (
    node: SyntaxNode,
    source: unknown,
    kind: Omit<ModuleImportRecord, "specifier" | "line">,
  ): void => {
    records.push({
      specifier: moduleString(source),
      line: lineAt(starts, node.start),
      ...kind,
    });
  };
  if (parsed.errors.length)
    records.push({
      specifier: computedModuleImport,
      typeOnly: false,
      reexport: false,
      dynamic: false,
      line: 0,
    });
  walkSourceAst(parsed.root, (node) => {
    switch (node.type) {
      case "ImportDeclaration":
        add(node, node.source, {
          typeOnly:
            node.importKind === "type" || everySpecifier(node, "importKind"),
          reexport: false,
          dynamic: false,
        });
        break;
      case "ExportNamedDeclaration":
      case "ExportAllDeclaration":
        if (node.source)
          add(node, node.source, {
            typeOnly:
              node.exportKind === "type" || everySpecifier(node, "exportKind"),
            reexport: true,
            dynamic: false,
          });
        break;
      case "TSImportType":
        add(node, node.source, {
          typeOnly: true,
          reexport: false,
          dynamic: false,
        });
        break;
      case "TSImportEqualsDeclaration":
        if (
          isSyntaxNode(node.moduleReference) &&
          node.moduleReference.type === "TSExternalModuleReference"
        )
          add(node, node.moduleReference.expression, {
            typeOnly: node.importKind === "type",
            reexport: false,
            dynamic: false,
          });
        break;
      case "ImportExpression":
        add(node, node.source, {
          typeOnly: false,
          reexport: false,
          dynamic: true,
        });
        break;
      case "CallExpression": {
        const callee = node.callee;
        if (
          isSyntaxNode(callee) &&
          (callee.type === "Import" ||
            (callee.type === "Identifier" && callee.name === "require"))
        ) {
          const args = Array.isArray(node.arguments) ? node.arguments : [];
          add(node, args[0], {
            typeOnly: false,
            reexport: false,
            dynamic: true,
          });
        }
        break;
      }
    }
  });
  return records;
}

/** Includes type-only, dynamic, and computed references. Unknown targets deny. */
export function collectModuleImportSpecifiers(
  parsed: ParsedSource,
): ReadonlySet<string> {
  return new Set(
    collectModuleImportRecords(parsed).map((record) => record.specifier),
  );
}
