import { createHash } from "node:crypto";
import { canonicalJson } from "@reviewrouter/features-review-run-control";

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** No payload field reaches the client unless its complete stored bytes match. */
export function projectSavedObservations(value: unknown) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 16)
    return null;
  const findings: Array<{
    title: string;
    message: string;
    suggestion: string | null;
    path: string | null;
    startLine: number | null;
    endLine: number | null;
    severity: string;
    category: string;
    evidence: string[];
  }> = [];
  let totalBytes = 0;
  for (const entry of value) {
    if (
      !record(entry) ||
      !record(entry.payload) ||
      typeof entry.hash !== "string" ||
      !/^[a-f0-9]{64}$/u.test(entry.hash) ||
      !Number.isInteger(entry.bytes)
    )
      return null;
    const bytes = Buffer.from(canonicalJson(entry.payload), "utf8");
    if (
      bytes.length !== entry.bytes ||
      bytes.length > 524288 ||
      createHash("sha256").update(bytes).digest("hex") !== entry.hash
    )
      return null;
    totalBytes += bytes.length;
    if (totalBytes > 1_048_576) return null;
    const rows = entry.payload.normalizedFindings;
    if (
      entry.payload.payloadVersion !== 2 ||
      !Array.isArray(rows) ||
      rows.length > 200
    )
      return null;
    for (const row of rows) {
      if (
        !record(row) ||
        typeof row.title !== "string" ||
        typeof row.message !== "string" ||
        (row.path !== null && typeof row.path !== "string") ||
        typeof row.severity !== "string" ||
        typeof row.category !== "string" ||
        !Array.isArray(row.evidence) ||
        row.evidence.some(
          (item) => typeof item !== "string" || item.length > 8192,
        ) ||
        !(row.suggestion === null || typeof row.suggestion === "string") ||
        (row.startLine !== null &&
          (!Number.isSafeInteger(row.startLine) ||
            (row.startLine as number) < 1)) ||
        (row.endLine !== null &&
          (!Number.isSafeInteger(row.endLine) || (row.endLine as number) < 1))
      )
        return null;
      if (
        row.title.length > 16000 ||
        row.message.length > 16_384 ||
        (row.path?.length ?? 0) > 4096 ||
        (row.suggestion?.length ?? 0) > 16_384 ||
        row.severity.length > 100 ||
        row.category.length > 128
      )
        return null;
      findings.push({
        title: row.title,
        message: row.message,
        suggestion: row.suggestion,
        path: row.path,
        startLine: row.startLine as number | null,
        endLine: row.endLine as number | null,
        severity: row.severity,
        category: row.category,
        evidence: row.evidence as string[],
      });
    }
  }
  return findings;
}
