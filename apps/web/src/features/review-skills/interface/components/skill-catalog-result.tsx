import type {
  ReviewSkillCatalogSource,
  ReviewSkillImportRefusal,
  ReviewSkillScan,
} from "../../application/catalog-contracts";

/** The exact checked source folder, with each path segment encoded. */
export function sourceUrl(source: ReviewSkillCatalogSource): string {
  const path = source.path.split("/").map(encodeURIComponent).join("/");
  return `https://github.com/${source.repository}/tree/${source.commit}/${path}`;
}

const refusalReasons: Record<ReviewSkillImportRefusal, string> = {
  too_large:
    "Its instructions are longer than 32 KB, the most ReviewRouter keeps for one skill.",
  invalid_header:
    "Its SKILL.md header with the name and description is missing or cannot be read safely.",
  invalid_content:
    "Its name, description or instructions do not fit a skill: for example, empty instructions, a description over 1024 characters, or characters that cannot be stored.",
};

export function UnsupportedSkill({
  reason,
  source,
}: {
  readonly reason: ReviewSkillImportRefusal;
  readonly source: ReviewSkillCatalogSource;
}) {
  return (
    <section aria-label="Skill not supported" className="space-y-3">
      <h3 className="text-lg font-semibold text-cyan-50">
        This skill cannot be added
      </h3>
      <p role="status" className="text-sm leading-6 text-slate-300">
        {refusalReasons[reason]}
      </p>
      <p className="text-sm leading-6 text-slate-400">
        You can open it on GitHub, copy the parts you need, and add them with
        Create skill.
      </p>
      <a
        href={sourceUrl(source)}
        target="_blank"
        rel="noopener noreferrer"
        className="break-words text-sm text-cyan-200 underline"
      >
        Open {source.repository} on GitHub
      </a>
    </section>
  );
}

export function ScanResult({ scan }: { readonly scan: ReviewSkillScan }) {
  const title =
    scan.verdict === "clear"
      ? "No issues found"
      : scan.verdict === "warnings"
        ? "Review warnings"
        : scan.verdict === "blocked"
          ? "Risk found"
          : "Could not complete check";
  return (
    <div className="space-y-2">
      <p
        role="status"
        className={`text-sm font-semibold ${scan.verdict === "clear" ? "text-emerald-200" : "text-amber-100"}`}
      >
        {title}
      </p>
      <p className="text-xs leading-5 text-slate-400">
        {scan.verdict === "blocked"
          ? "This skill cannot be added because the check found a serious risk."
          : scan.verdict === "incomplete"
            ? "Check the skill again before adding it."
            : "Checks can miss risks. Review the instructions before adding them."}
      </p>
      {scan.findings.length ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-cyan-100">
            Show findings ({scan.findings.length})
          </summary>
          <ul className="mt-3 space-y-3">
            {scan.findings.map((finding, index) => (
              <li
                key={index}
                className="space-y-1 border-l border-amber-200/30 pl-3"
              >
                <p className="whitespace-pre-wrap break-words text-slate-300">
                  {finding.explanation}
                </p>
                {finding.line !== null ? (
                  <p className="text-xs text-slate-400">Line {finding.line}</p>
                ) : null}
                {finding.remediation ? (
                  <p className="whitespace-pre-wrap break-words text-sm text-slate-400">
                    {finding.remediation}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
