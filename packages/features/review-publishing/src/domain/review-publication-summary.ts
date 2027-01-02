import { scmProviderCapability } from "@reviewrouter/shared/scm";
import {
  assessMergeRisk,
  formatMergeRiskReason,
  type MergeRiskAssessment,
  type MergeRiskChangeFacts,
  type MergeRiskPriorFindings,
  type MergeRiskScore,
} from "@reviewrouter/shared";
import type {
  ReviewFinding,
  ReviewFindingSeverity,
  ReviewPublicationTarget,
} from "./review-publication";

const maxPublicationBodyBytes = 60_000;
export type ReviewSummaryState = "complete" | "incomplete";

export type ReviewSummaryLocale =
  | "en"
  | "ru"
  | "uk"
  | "es"
  | "pt"
  | "fr"
  | "de"
  | "it"
  | "zh"
  | "ja"
  | "ko";

type SeverityCounts = {
  readonly total: number;
  readonly critical: number;
  readonly major: number;
  readonly minor: number;
  readonly info: number;
};

type ReviewSummaryCopy = {
  readonly noFindingsStatus: string;
  readonly findingsStatus: (counts: SeverityCounts) => string;
  readonly details: string;
  readonly incomplete: string;
  readonly moreFindings: (count: number) => string;
};

export function resolveReviewSummaryLocale(
  language: string | undefined,
): ReviewSummaryLocale {
  const normalized = language?.trim().toLowerCase() ?? "";
  if (
    !normalized ||
    normalized === "en" ||
    normalized.startsWith("en-") ||
    normalized === "english"
  ) {
    return "en";
  }
  if (
    normalized.startsWith("ru") ||
    normalized.includes("рус") ||
    normalized === "russian"
  ) {
    return "ru";
  }
  if (
    normalized.startsWith("uk") ||
    normalized.includes("укр") ||
    normalized === "ukrainian"
  ) {
    return "uk";
  }
  if (
    normalized.startsWith("es") ||
    normalized === "spanish" ||
    normalized.includes("español")
  ) {
    return "es";
  }
  if (
    normalized.startsWith("pt") ||
    normalized === "portuguese" ||
    normalized.includes("portugu")
  ) {
    return "pt";
  }
  if (
    normalized.startsWith("fr") ||
    normalized === "french" ||
    normalized.includes("français")
  ) {
    return "fr";
  }
  if (
    normalized.startsWith("de") ||
    normalized === "german" ||
    normalized.includes("deutsch")
  ) {
    return "de";
  }
  if (
    normalized.startsWith("it") ||
    normalized === "italian" ||
    normalized.includes("italiano")
  ) {
    return "it";
  }
  if (
    normalized.startsWith("zh") ||
    normalized === "chinese" ||
    normalized.includes("中文") ||
    normalized.includes("汉语") ||
    normalized.includes("漢語")
  ) {
    return "zh";
  }
  if (
    normalized.startsWith("ja") ||
    normalized === "japanese" ||
    normalized.includes("日本")
  ) {
    return "ja";
  }
  if (
    normalized.startsWith("ko") ||
    normalized === "korean" ||
    normalized.includes("한국") ||
    normalized.includes("조선")
  ) {
    return "ko";
  }
  return "en";
}

export function renderFindingsSummaryMarkdown(input: {
  readonly language?: string | undefined;
  readonly findings: readonly ReviewFinding[];
  readonly target?: ReviewPublicationTarget | undefined;
  readonly sourceBaseUrl?: string | undefined;
  readonly reviewState?: ReviewSummaryState | undefined;
  readonly bannerBaseUrl?: string | undefined;
  /** Measured diff facts for the merge-risk score; omit when unknown. */
  readonly change?: MergeRiskChangeFacts | undefined;
  readonly priorFindings?: MergeRiskPriorFindings | undefined;
  readonly maxBytes?: number | undefined;
}): string {
  const maxBytes = input.maxBytes ?? maxPublicationBodyBytes;
  const locale = resolveReviewSummaryLocale(input.language);
  const copy = copies[locale];
  const counts = countFindingsBySeverity(input.findings);
  const heading =
    counts.total === 0 ? copy.noFindingsStatus : copy.findingsStatus(counts);
  const icon =
    counts.critical > 0
      ? "🔴"
      : counts.major > 0
        ? "🟠"
        : counts.total > 0
          ? "🟡"
          : "⚪";
  const lines = [`${icon} **${heading}**`];
  if (input.reviewState === "incomplete") lines.push("", copy.incomplete);
  const riskInput = {
    findings: counts,
    reviewState: input.reviewState,
    change: input.change,
    priorFindings: input.priorFindings,
  };
  const risk = assessMergeRisk(riskInput);
  const complete =
    input.reviewState === "complete" && !!input.change && !input.change.partial;
  // Incomplete review lowers the existing score by design. That penalty alone
  // is insufficient evidence for a risk level on the public indicator.
  const evidenceScore =
    input.reviewState === "incomplete"
      ? assessMergeRisk({ ...riskInput, reviewState: undefined }).score
      : risk.score;
  const merge =
    complete || evidenceScore <= 3 ? levelByMergeScore[risk.score] : "unknown";
  const sorted = [...input.findings].sort(compareFindings);
  const securityFinding = sorted.find(
    (finding) => finding.category === "security" && finding.location,
  );
  const security = securityFinding
    ? securityLevels[securityFinding.severity]
    : "unknown";
  lines.push(
    "",
    renderRisks({
      merge,
      security,
      risk,
      complete,
      reviewState: input.reviewState,
      headSha: input.target?.headSha,
      securityEvidence: securityFinding
        ? renderLocation(securityFinding, input) ||
          escapeMarkdownInline(securityFinding.title)
        : undefined,
    }),
  );
  const banner =
    scmProviderCapability(input.target?.provider, "workflowProvisioning") &&
    (input.reviewState === "complete" || input.reviewState === "incomplete")
      ? renderRiskBanner(input.bannerBaseUrl, merge, security)
      : "";
  if (banner) lines.push("", banner);
  let omitted = 0;
  for (let index = 0; index < sorted.length; index += 1) {
    const finding = sorted[index]!;
    const block = renderFinding(
      finding,
      input,
      copy.details,
      sorted.length <= 3,
    );
    // Reserve the omission notice before accepting any complete finding block.
    const notice = copy.moreFindings(sorted.length);
    if (utf8Bytes([...lines, "", block, "", notice].join("\n")) > maxBytes) {
      omitted = sorted.length - index;
      break;
    }
    lines.push("", block);
  }
  if (omitted > 0) lines.push("", copy.moreFindings(omitted));
  // Production's 60KB budget always accommodates status + notice. Tiny caller
  // budgets must also remain bounded, without cutting a Markdown/HTML block.
  const result = lines.join("\n");
  return utf8Bytes(result) <= maxBytes ? result : "";
}

function renderFinding(
  finding: ReviewFinding,
  input: {
    readonly target?: ReviewPublicationTarget | undefined;
    readonly sourceBaseUrl?: string | undefined;
    readonly language?: string | undefined;
  },
  details: string,
  expanded: boolean,
): string {
  const title = `**[${finding.severity}] ${escapeMarkdownInline(finding.title.trim())}**`;
  const location = renderLocation(finding, input);
  const body = safeBody(finding.body.trimEnd());
  if (!expanded) {
    const summaryLabel =
      `[${finding.severity}] ${finding.title.trim()}${formatFindingLocation(finding) ? ` · ${formatFindingLocation(finding)}` : ""}`.replace(
        /\s+/g,
        " ",
      );
    return [
      "<details>",
      `<summary>${escapeHtml(summaryLabel)}</summary>`,
      "",
      ...(location ? [location, ""] : []),
      body,
      "",
      "</details>",
    ].join("\n");
  }
  const excerpt = firstParagraph(
    finding.body,
    resolveReviewSummaryLocale(input.language),
  );
  return [
    title,
    ...(location ? [location] : []),
    ...(excerpt ? ["", escapeMarkdownInline(excerpt)] : []),
    "",
    "<details>",
    `<summary>${details}</summary>`,
    "",
    body,
    "",
    "</details>",
  ].join("\n");
}

function firstParagraph(body: string, locale: ReviewSummaryLocale): string {
  const first =
    body.replace(/^(?:[ \t]*\r?\n)+/, "").split(/\r?\n\s*\r?\n/, 1)[0] ?? "";
  if (
    /^(?: {4}|\t| {0,3}(?:`{3,}|~{3,}|<|#{1,6}\s|>|[-*+]\s|\d+[.)]\s|\|))/.test(
      first,
    ) ||
    /\n\s*\|?\s*:?-{3,}/.test(first)
  )
    return "";
  const lines = first.split(/\r?\n/);
  const interruption = lines.findIndex(
    (line, index) => index > 0 && interruptsParagraph(line),
  );
  const paragraph = (interruption < 0 ? lines : lines.slice(0, interruption))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(paragraph);
  if (chars.length <= 320) return paragraph;
  const prefix = chars.slice(0, 319).join("");
  const boundary = prefix.lastIndexOf(" ");
  if (boundary > 0) return `${prefix.slice(0, boundary).trimEnd()}…`;
  // Languages without spaces still have word boundaries; do not hard-cut a
  // word, identifier or URL just because it exceeds the preview budget.
  if (
    !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(
      prefix,
    )
  )
    return "";
  const urlTokens = Array.from(
    paragraph.matchAll(/\b(?:[a-z][a-z\d+.-]*:|www\.)\S+/giu),
    (match) => ({ start: match.index, end: match.index + match[0].length }),
  );
  let usedChars = 0;
  let wordEnd = 0;
  for (const segment of new Intl.Segmenter(locale, {
    granularity: "word",
  }).segment(paragraph)) {
    usedChars += Array.from(segment.segment).length;
    if (usedChars > 319) break;
    const end = segment.index + segment.segment.length;
    if (
      segment.isWordLike &&
      !urlTokens.some((url) => end > url.start && end < url.end)
    )
      wordEnd = end;
  }
  return wordEnd > 0 ? `${paragraph.slice(0, wordEnd)}…` : "";
}

function interruptsParagraph(line: string): boolean {
  const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (fence && (fence[1]![0] === "~" || !fence[2]!.includes("`"))) return true;
  // Unlike indented code, fences, block quotes, headings and nonempty lists
  // starting at 1 can interrupt an ordinary paragraph without a blank line.
  if (/^ {0,3}(?:#{1,6}(?:[ \t]|$)|>|[-+*][ \t]+\S|1[.)][ \t]+\S)/.test(line))
    return true;
  if (/^ {0,3}(?:(?:\*[ \t]*){3,}|(?:_[ \t]*){3,}|(?:-[ \t]*){3,})$/.test(line))
    return true;
  // CommonMark HTML block types 1-6 interrupt paragraphs. Inline/custom tags
  // (type 7) do not, so a continued <span> remains part of the paragraph.
  return /^ {0,3}<(?:!--|\?|!\[CDATA\[|![A-Z]|\/?(?:script|pre|style|textarea|address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:[ \t]|\/?>|$))/i.test(
    line,
  );
}

function safeBody(value: string): string {
  let fence:
    | {
        readonly char: string;
        readonly length: number;
        readonly indent: number;
      }
    | undefined;
  const lines = value.split(/\r?\n/).map((line) => {
    const closer = /^( *)(`{3,}|~{3,})[ \t]*$/.exec(line);
    if (
      fence &&
      closer &&
      closer[1]!.length <= fence.indent + 3 &&
      closer[2]![0] === fence.char &&
      closer[2]!.length >= fence.length
    ) {
      // Normalize closers that would either leave a list container or exceed
      // top-level fence indentation, keeping following prose outside code.
      const closingLine =
        closer[1]!.length < fence.indent || closer[1]!.length > 3
          ? " ".repeat(fence.indent) + closer[2]!
          : line;
      fence = undefined;
      return closingLine;
    }
    let prefix = "";
    if (
      fence &&
      fence.indent > 0 &&
      line.trim() &&
      /^ */.exec(line)![0].length < fence.indent
    ) {
      // Close inside the original container before dedented prose/HTML. Merely
      // forgetting the fence could reinterpret its later closer as an opener.
      prefix = `${" ".repeat(fence.indent)}${fence.char.repeat(fence.length)}\n`;
      fence = undefined;
    }
    const match = /^( {0,3})(`{3,}|~{3,})(.*)$/.exec(line);
    if (match) {
      const delimiter = match[2]!;
      if (!fence) {
        if (delimiter[0] === "`" && match[3]?.includes("`"))
          return prefix + escapeHtml(line);
        fence = {
          char: delimiter[0]!,
          length: delimiter.length,
          indent: match[1]!.length,
        };
      }
      return prefix + line;
    }
    return prefix + (fence ? line : escapeOutsideInlineCode(line));
  });
  if (fence)
    lines.push(" ".repeat(fence.indent) + fence.char.repeat(fence.length));
  return lines.join("\n");
}

function escapeOutsideInlineCode(line: string): string {
  const runs = Array.from(line.matchAll(/`+/g));
  let cursor = 0;
  let escaped = "";
  for (let index = 0; index < runs.length; index += 1) {
    const opener = runs[index]!;
    const precedingSlashes = /\\*$/.exec(line.slice(0, opener.index))![0]
      .length;
    if (precedingSlashes % 2 === 1) continue;
    const closeIndex = runs.findIndex(
      (run, candidate) =>
        candidate > index && run[0].length === opener[0].length,
    );
    if (closeIndex < 0) continue;
    const closer = runs[closeIndex]!;
    const end = closer.index + closer[0].length;
    escaped += escapeHtml(line.slice(cursor, opener.index));
    // Preserve inline source literally, while retaining disclosure neutralization
    // for the comment's structural scanners as well as Markdown renderers.
    escaped += line
      .slice(opener.index, end)
      .replace(/<\/?(?:details|summary)\b[^>]*>/gi, escapeHtml);
    cursor = end;
    index = closeIndex;
  }
  return escaped + escapeHtml(line.slice(cursor));
}

function renderLocation(
  finding: ReviewFinding,
  input: {
    readonly target?: ReviewPublicationTarget | undefined;
    readonly sourceBaseUrl?: string | undefined;
  },
): string {
  const label = formatFindingLocation(finding);
  if (!label) return "";
  const literalLabel = label.replace(/\s+/g, " ");
  const ticks = "`".repeat(
    Math.max(
      0,
      ...Array.from(literalLabel.matchAll(/`+/g), (run) => run[0].length),
    ) + 1,
  );
  const fallback = literalLabel.includes("`")
    ? `${ticks} ${literalLabel} ${ticks}`
    : `${ticks}${literalLabel}${ticks}`;
  const target = input.target;
  const location = finding.location;
  if (!target || !location || !/^[a-f0-9]{40}$/i.test(target.headSha))
    return fallback;
  const sha =
    location.newLine === undefined && location.oldLine !== undefined
      ? target.baseSha
      : target.headSha;
  if (!sha || !/^[a-f0-9]{40}$/i.test(sha)) return fallback;
  const base = safeHttpsBase(
    input.sourceBaseUrl ??
      (scmProviderCapability(target.provider, "workflowProvisioning")
        ? "https://github.com"
        : ""),
  );
  const parts = target.repositoryFullName.split("/");
  if (
    !base ||
    parts.some((part) => !part || part === "." || part === "..") ||
    (scmProviderCapability(target.provider, "workflowProvisioning") &&
      parts.length !== 2)
  )
    return fallback;
  const pathParts = location.filePath.split("/");
  if (pathParts.some((part) => !part || part === "." || part === ".."))
    return fallback;
  const path = pathParts.map(encodeURIComponent).join("/");
  const repo = parts.map(encodeURIComponent).join("/");
  const line = location.newLine ?? location.oldLine;
  const url = `${base}/${repo}/${scmProviderCapability(target.provider, "gatewayOnlyReview") ? "-/blob" : "blob"}/${sha}/${path}${line ? `#L${line}` : ""}`;
  return `[${escapeMarkdownInline(label)}](<${url}>)`;
}

type RiskLevel = MergeRiskScore | "unknown";

const riskLabels: Record<RiskLevel, string> = {
  1: "Minimal",
  2: "Low",
  3: "Moderate",
  4: "High",
  5: "Critical",
  unknown: "Insufficient evidence",
};

const levelByMergeScore: Record<MergeRiskScore, MergeRiskScore> = {
  1: 5,
  2: 4,
  3: 3,
  4: 2,
  5: 1,
};

const securityLevels: Record<ReviewFindingSeverity, MergeRiskScore> = {
  critical: 5,
  major: 4,
  minor: 3,
  info: 2,
};

function riskText(level: RiskLevel): string {
  return level === "unknown"
    ? riskLabels[level]
    : `${riskLabels[level]} · Level ${level} of 5`;
}

function renderRiskBanner(
  bannerBaseUrl: string | undefined,
  merge: RiskLevel,
  security: RiskLevel,
): string {
  const base = safeHttpsBase(bannerBaseUrl ?? "");
  if (!base) return "";
  const url = (layout: "wide" | "compact") => {
    const query = new URLSearchParams({
      merge: String(merge),
      security: String(security),
      layout,
    });
    return `${base}/review-risk/v1.svg?${query}`;
  };
  const alt = `Merge risk: ${riskText(merge)}. Security risk: ${riskText(security)}.`;
  return [
    "<picture>",
    `<source media="(max-width: 600px)" srcset="${escapeHtml(url("compact"))}">`,
    `<img src="${escapeHtml(url("wide"))}" alt="${escapeHtml(alt)}" width="100%">`,
    "</picture>",
  ].join("\n");
}

function renderRisks(input: {
  readonly merge: RiskLevel;
  readonly security: RiskLevel;
  readonly risk: MergeRiskAssessment;
  readonly complete: boolean;
  readonly reviewState: ReviewSummaryState | undefined;
  readonly headSha: string | undefined;
  readonly securityEvidence: string | undefined;
}): string {
  const reasons = input.risk.reasons
    .filter(
      (reason) =>
        input.complete ||
        (reason.code !== "no_blocking_findings" &&
          reason.code !== "small_change" &&
          reason.code !== "review_incomplete"),
    )
    .map(formatMergeRiskReason);
  const incompleteReason =
    input.reviewState === "complete"
      ? "complete change statistics unavailable"
      : "full review coverage unavailable";
  if (!input.complete) reasons.push(incompleteReason);
  const head = input.headSha
    ? ` · reviewed commit \`${escapeMarkdownInline(input.headSha.slice(0, 12))}\``
    : "";
  return [
    `**Merge risk: ${riskText(input.merge)}**${head}`,
    `<sub>Why this level: ${escapeHtml(reasons.join("; "))}.</sub>`,
    "",
    `**Security risk: ${riskText(input.security)}**`,
    input.securityEvidence
      ? `Security finding: ${input.securityEvidence}. Assessment scoped to review findings.${input.reviewState === "complete" ? "" : " Full review coverage unavailable."}`
      : "This review has no location-backed security finding to support a rating.",
  ].join("\n");
}

function safeHttpsBase(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
      ? url.href.replace(/\/+$/, "")
      : null;
  } catch {
    return null;
  }
}

function compareFindings(left: ReviewFinding, right: ReviewFinding): number {
  const rank: Record<ReviewFindingSeverity, number> = {
    critical: 4,
    major: 3,
    minor: 2,
    info: 1,
  };
  return (
    rank[right.severity] - rank[left.severity] ||
    (left.fingerprint < right.fingerprint
      ? -1
      : left.fingerprint > right.fingerprint
        ? 1
        : 0)
  );
}

function countFindingsBySeverity(
  findings: readonly ReviewFinding[],
): SeverityCounts {
  return findings.reduce(
    (counts, finding) => ({
      ...counts,
      total: counts.total + 1,
      [finding.severity]: counts[finding.severity] + 1,
    }),
    { total: 0, critical: 0, major: 0, minor: 0, info: 0 },
  );
}

function formatFindingLocation(finding: ReviewFinding): string {
  if (!finding.location) return "";
  const line = finding.location.newLine ?? finding.location.oldLine;
  return line
    ? `${finding.location.filePath}:${line}`
    : finding.location.filePath;
}

function formatSeverityCounts(counts: SeverityCounts): string {
  return (
    (
      [
        ["critical", counts.critical],
        ["major", counts.major],
        ["minor", counts.minor],
        ["info", counts.info],
      ] as const
    )
      .filter(([, count]) => count > 0)
      .map(([label, count]) => `${count} ${label}`)
      .join(", ") || "0"
  );
}

function slavicFindingWord(
  count: number,
  forms: [string, string, string],
): string {
  const mod100 = count % 100;
  const mod10 = count % 10;
  if (mod100 >= 11 && mod100 <= 14) {
    return forms[2];
  }
  if (mod10 === 1) {
    return forms[0];
  }
  if (mod10 >= 2 && mod10 <= 4) {
    return forms[1];
  }
  return forms[2];
}

const copies: Record<ReviewSummaryLocale, ReviewSummaryCopy> = {
  en: {
    noFindingsStatus: "No findings",
    findingsStatus: (counts) =>
      `${formatSeverityCounts(counts)} ${counts.total === 1 ? "finding" : "findings"}`,
    details: "Details",
    incomplete: "⚠️ Review incomplete. This result is not an all-clear.",
    moreFindings: (count) =>
      `**${count} more ${count === 1 ? "finding" : "findings"} omitted from this summary because of size limits.**`,
  },
  ru: {
    noFindingsStatus: "Замечаний нет",
    findingsStatus: (counts) =>
      `${formatSeverityCounts(counts)} ${slavicFindingWord(counts.total, ["замечание", "замечания", "замечаний"])}`,
    details: "Подробности",
    incomplete:
      "⚠️ Ревью не завершено. Этот результат не означает отсутствия проблем.",
    moreFindings: (count) =>
      `**Ещё ${count} ${slavicFindingWord(count, ["замечание", "замечания", "замечаний"])} не влезли в это сообщение из‑за лимита размера.**`,
  },
  uk: {
    noFindingsStatus: "Зауважень немає",
    findingsStatus: (counts) =>
      `${formatSeverityCounts(counts)} ${slavicFindingWord(counts.total, ["зауваження", "зауваження", "зауважень"])}`,
    details: "Подробиці",
    incomplete:
      "⚠️ Рев'ю не завершено. Цей результат не означає відсутності проблем.",
    moreFindings: (count) =>
      `**Ще ${count} ${slavicFindingWord(count, ["зауваження", "зауваження", "зауважень"])} не вмістилися в це повідомлення через ліміт розміру.**`,
  },
  es: {
    noFindingsStatus: "Sin hallazgos",
    findingsStatus: (counts) =>
      `${formatSeverityCounts(counts)} ${counts.total === 1 ? "hallazgo" : "hallazgos"}`,
    details: "Detalles",
    incomplete:
      "⚠️ Revisión incompleta. Este resultado no confirma la ausencia de problemas.",
    moreFindings: (count) =>
      `**${count} ${count === 1 ? "hallazgo más omitido" : "hallazgos más omitidos"} de este resumen por el límite de tamaño.**`,
  },
  pt: {
    noFindingsStatus: "Nenhum achado",
    findingsStatus: (counts) =>
      `${formatSeverityCounts(counts)} ${counts.total === 1 ? "achado" : "achados"}`,
    details: "Detalhes",
    incomplete:
      "⚠️ Revisão incompleta. Este resultado não confirma a ausência de problemas.",
    moreFindings: (count) =>
      `**Mais ${count} ${count === 1 ? "achado omitido" : "achados omitidos"} deste resumo por limite de tamanho.**`,
  },
  fr: {
    noFindingsStatus: "Aucune anomalie",
    findingsStatus: (counts) =>
      `${formatSeverityCounts(counts)} ${counts.total === 1 ? "anomalie" : "anomalies"}`,
    details: "Détails",
    incomplete:
      "⚠️ Revue incomplète. Ce résultat ne confirme pas l'absence de problèmes.",
    moreFindings: (count) =>
      `**${count} ${count === 1 ? "anomalie supplémentaire omise" : "anomalies supplémentaires omises"} de ce résumé à cause de la limite de taille.**`,
  },
  de: {
    noFindingsStatus: "Keine Befunde",
    findingsStatus: (counts) =>
      `${formatSeverityCounts(counts)} ${counts.total === 1 ? "Befund" : "Befunde"}`,
    details: "Details",
    incomplete:
      "⚠️ Review unvollständig. Dieses Ergebnis bestätigt keine Fehlerfreiheit.",
    moreFindings: (count) =>
      `**${count} weitere ${count === 1 ? "Befund" : "Befunde"} fehlen in dieser Zusammenfassung wegen des Größenlimits.**`,
  },
  it: {
    noFindingsStatus: "Nessun rilievo",
    findingsStatus: (counts) =>
      `${formatSeverityCounts(counts)} ${counts.total === 1 ? "rilievo" : "rilievi"}`,
    details: "Dettagli",
    incomplete:
      "⚠️ Revisione incompleta. Questo risultato non conferma l'assenza di problemi.",
    moreFindings: (count) =>
      `**Altri ${count} ${count === 1 ? "rilievo omesso" : "rilievi omessi"} da questo riassunto per il limite di dimensione.**`,
  },
  zh: {
    noFindingsStatus: "无问题",
    findingsStatus: (counts) => `${formatSeverityCounts(counts)} 个问题`,
    details: "详细信息",
    incomplete: "⚠️ 审查未完成。此结果不代表没有问题。",
    moreFindings: (count) => `**受篇幅限制，本摘要还省略了 ${count} 条问题。**`,
  },
  ja: {
    noFindingsStatus: "指摘なし",
    findingsStatus: (counts) => `指摘 ${formatSeverityCounts(counts)} 件`,
    details: "詳細",
    incomplete: "⚠️ レビュー未完了。この結果は問題がないことを示しません。",
    moreFindings: (count) =>
      `**サイズ制限のため、この要約から指摘がさらに ${count} 件省略されています。**`,
  },
  ko: {
    noFindingsStatus: "이슈 없음",
    findingsStatus: (counts) => `이슈 ${formatSeverityCounts(counts)}개`,
    details: "세부 정보",
    incomplete:
      "⚠️ 검토가 완료되지 않았습니다. 이 결과는 문제가 없음을 의미하지 않습니다.",
    moreFindings: (count) =>
      `**크기 제한 때문에 이 요약에서 이슈 ${count}개가 더 생략되었습니다.**`,
  },
};

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function escapeMarkdownInline(value: string): string {
  return escapeHtml(value.replace(/\s+/g, " "))
    .replaceAll("\\", "\\\\")
    .replace(/([`*_[\]~])/g, "\\$1");
}

function utf8Bytes(value: string): number {
  return Buffer.byteLength(value, "utf8");
}
