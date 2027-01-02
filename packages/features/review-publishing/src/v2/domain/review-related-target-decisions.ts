/**
 * A model's comparisons are claims, not authority. This function only derives
 * a deterministic candidate decision from a complete comparison matrix. The
 * caller must independently bind the inputs to accepted evidence and recheck
 * the entire target context against SCM at the publication effect boundary.
 */
export type RelatedTargetFindingComparison = Readonly<{
  observationId: string;
  findingIndex: number;
  /** Server-validated identity of the captured reviewer lane. */
  providerVoteIdentityHash: string;
  /** The independently authenticated target set for this finding's slot. */
  targetIds: readonly string[];
  comparisons: readonly Readonly<{
    targetId: string;
    verdict: "same" | "different" | "uncertain";
  }>[];
}>;

export type RelatedTargetFindingDecision = Readonly<{
  observationId: string;
  findingIndex: number;
}> &
  (
    | Readonly<{ kind: "same"; targetId: string }>
    | Readonly<{ kind: "different" }>
    | Readonly<{ kind: "uncertain" }>
    | Readonly<{ kind: "ambiguous" }>
  );

/** Returns null for an incomplete, malformed, or duplicated matrix. */
export function deriveRelatedTargetFindingDecisions(
  input: Readonly<{
    findings: readonly RelatedTargetFindingComparison[];
  }>,
): readonly RelatedTargetFindingDecision[] | null {
  if (!Array.isArray(input.findings)) return null;
  const seen = new Set<string>();
  const candidates: Array<{
    observationId: string;
    findingIndex: number;
    same: string[];
    uncertain: boolean;
  }> = [];
  const claims = new Map<string, Map<string, number>>();
  for (const finding of input.findings) {
    if (
      !finding ||
      typeof finding.observationId !== "string" ||
      !finding.observationId ||
      typeof finding.providerVoteIdentityHash !== "string" ||
      !/^[a-f0-9]{64}$/.test(finding.providerVoteIdentityHash) ||
      !Number.isSafeInteger(finding.findingIndex) ||
      finding.findingIndex < 0 ||
      !Array.isArray(finding.targetIds) ||
      finding.targetIds.length > 8 ||
      !Array.isArray(finding.comparisons) ||
      finding.comparisons.length !== finding.targetIds.length
    )
      return null;
    const targets: readonly string[] = finding.targetIds;
    if (
      targets.some(
        (id, i) =>
          typeof id !== "string" ||
          !/^rrt_[a-f0-9]{16}$/.test(id) ||
          (i > 0 && targets[i - 1]! >= id),
      )
    )
      return null;
    const key = JSON.stringify([finding.observationId, finding.findingIndex]);
    if (seen.has(key)) return null;
    seen.add(key);
    const same: string[] = [];
    let uncertain = false;
    for (let i = 0; i < targets.length; i++) {
      const comparison = finding.comparisons[i];
      if (
        !comparison ||
        comparison.targetId !== targets[i] ||
        !["same", "different", "uncertain"].includes(comparison.verdict)
      )
        return null;
      if (comparison.verdict === "same") {
        same.push(comparison.targetId);
        const votes =
          claims.get(comparison.targetId) ?? new Map<string, number>();
        votes.set(
          finding.providerVoteIdentityHash,
          (votes.get(finding.providerVoteIdentityHash) ?? 0) + 1,
        );
        claims.set(comparison.targetId, votes);
      } else if (comparison.verdict === "uncertain") uncertain = true;
    }
    candidates.push({
      observationId: finding.observationId,
      findingIndex: finding.findingIndex,
      same,
      uncertain,
    });
  }
  return candidates.map(({ observationId, findingIndex, same, uncertain }) => {
    const source = { observationId, findingIndex };
    if (
      same.length > 1 ||
      (same.length === 1 &&
        [...(claims.get(same[0]!)?.values() ?? [])].some(
          (count) => count !== 1,
        ))
    )
      return { ...source, kind: "ambiguous" as const };
    if (uncertain) return { ...source, kind: "uncertain" as const };
    if (same.length === 1)
      return { ...source, kind: "same" as const, targetId: same[0]! };
    return { ...source, kind: "different" as const };
  });
}

export type RelatedTargetProjectionBinding = Readonly<{
  observationId: string;
  findingIndex: number;
  targetId: string;
  lineageId: string;
}>;

/**
 * Verify the model-derived bindings in a persisted projection against the
 * accepted evidence and independently resolved target lineage. This checks
 * consistency only: the caller must still establish evidence provenance,
 * enforce fresh SCM authority, and guard each external publication effect.
 */
export function verifyRelatedTargetProjectionBindings(
  input: Readonly<{
    authoritativeObservationIds: readonly string[];
    findings: readonly RelatedTargetFindingComparison[];
    targetLineages: readonly Readonly<{
      targetId: string;
      lineageId: string;
    }>[];
    bindings: readonly RelatedTargetProjectionBinding[];
    occurrences: readonly Readonly<{
      lineageId: string;
      observationIds: readonly string[];
    }>[];
  }>,
): boolean {
  if (
    !Array.isArray(input.authoritativeObservationIds) ||
    !Array.isArray(input.findings) ||
    !Array.isArray(input.targetLineages) ||
    !Array.isArray(input.bindings) ||
    !Array.isArray(input.occurrences)
  )
    return false;
  const authority = new Set(input.authoritativeObservationIds);
  if (
    authority.size !== input.authoritativeObservationIds.length ||
    input.authoritativeObservationIds.some(
      (id) => typeof id !== "string" || !id,
    ) ||
    input.findings.some(
      (finding) => !finding || !authority.has(finding.observationId),
    )
  )
    return false;
  const decisions = deriveRelatedTargetFindingDecisions({
    findings: input.findings,
  });
  if (
    !decisions ||
    decisions.some(
      (row) => row.kind === "ambiguous" || row.kind === "uncertain",
    )
  )
    return false;
  const lineages = new Map<string, string>();
  const lineageIds = new Set<string>();
  for (const row of input.targetLineages) {
    if (
      !row ||
      !/^rrt_[a-f0-9]{16}$/.test(row.targetId) ||
      typeof row.lineageId !== "string" ||
      !row.lineageId ||
      lineages.has(row.targetId) ||
      lineageIds.has(row.lineageId)
    )
      return false;
    lineages.set(row.targetId, row.lineageId);
    lineageIds.add(row.lineageId);
  }
  const occurrences = new Map<
    string,
    Readonly<{ lineageId: string; observationIds: readonly string[] }>
  >();
  for (const occurrence of input.occurrences) {
    if (
      !occurrence ||
      typeof occurrence.lineageId !== "string" ||
      !occurrence.lineageId ||
      !Array.isArray(occurrence.observationIds) ||
      occurrences.has(occurrence.lineageId)
    )
      return false;
    occurrences.set(occurrence.lineageId, occurrence);
  }
  const expected = decisions.filter((row) => row.kind === "same");
  if (input.bindings.length !== expected.length) return false;
  const bindings = new Map<string, RelatedTargetProjectionBinding>();
  for (const binding of input.bindings) {
    if (
      !binding ||
      typeof binding.observationId !== "string" ||
      !Number.isSafeInteger(binding.findingIndex) ||
      binding.findingIndex < 0
    )
      return false;
    const key = JSON.stringify([binding.observationId, binding.findingIndex]);
    if (bindings.has(key)) return false;
    bindings.set(key, binding);
  }
  for (const row of expected) {
    if (row.kind !== "same") return false;
    const binding = bindings.get(
      JSON.stringify([row.observationId, row.findingIndex]),
    );
    const lineage = lineages.get(row.targetId);
    if (
      !binding ||
      !lineage ||
      binding.targetId !== row.targetId ||
      binding.lineageId !== lineage ||
      !occurrences.get(lineage)?.observationIds.includes(row.observationId)
    )
      return false;
  }
  return true;
}
