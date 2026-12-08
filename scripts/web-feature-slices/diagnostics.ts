/**
 * One finding. `from`/`to` are scopes (feature identity, `platform:<name>`,
 * `app`, `composition`, ...) and form the ratchet key with `rule`, so a
 * baseline survives file moves inside a feature.
 */
export type WebDiagnostic = Readonly<{
  rule: string;
  message: string;
  from: string;
  to: string;
  path?: string;
  line?: number;
  severity?: "error" | "warning";
}>;

export function formatDiagnostic(diagnostic: WebDiagnostic): string {
  const where =
    diagnostic.path === undefined
      ? ""
      : `${diagnostic.path}${diagnostic.line ? `:${diagnostic.line}` : ""} `;
  const level = diagnostic.severity === "warning" ? "warning " : "";
  return `${level}[${diagnostic.rule}] ${where}${diagnostic.message}`;
}

export function sortDiagnostics(
  diagnostics: readonly WebDiagnostic[],
): WebDiagnostic[] {
  const key = (d: WebDiagnostic): string =>
    `${d.rule}\u0000${d.path ?? ""}\u0000${String(d.line ?? 0).padStart(9, "0")}\u0000${d.message}`;
  return [...diagnostics].sort((a, b) => (key(a) < key(b) ? -1 : 1));
}
