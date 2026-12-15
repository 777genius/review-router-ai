/** Escape GitLab quick actions before publishing untrusted review text. */
export function escapeGitLabQuickActions(body: string): string {
  let fence: { readonly char: "`" | "~"; readonly length: number } | null =
    null;
  return body
    .replaceAll("\r", "")
    .split("\n")
    .map((line) => {
      if (fence) {
        const close = /^ {0,3}(`+|~+)[ \t]*$/u.exec(line);
        if (
          close &&
          close[1]![0] === fence.char &&
          close[1]!.length >= fence.length
        )
          fence = null;
        return line;
      }
      const open = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(line);
      if (open && !(open[1]![0] === "`" && open[2]!.includes("`"))) {
        fence = { char: open[1]![0] as "`" | "~", length: open[1]!.length };
        return line;
      }
      return line.replace(/^\//u, "\\/");
    })
    .join("\n");
}
