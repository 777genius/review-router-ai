export type AccountSourceProvider = "github" | "gitlab";

/** What ReviewRouter knows about one provider's repositories for one person. */
export type AccountSourceFacts = {
  readonly provider: AccountSourceProvider;
  readonly repositories: number;
  readonly installations: number;
  /** Installations the provider reports as broken or suspended. */
  readonly needingAttention: number;
  readonly lastSyncedAt: Date | null;
};

const unitsMs = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
] as const;

/** One short line for the last repository sync, never a clock reading. */
export function describeSyncAge(lastSyncedAt: Date | null, now: Date): string {
  if (lastSyncedAt === null) return "Not synced yet";
  const elapsed = now.getTime() - lastSyncedAt.getTime();
  for (const [unit, size] of unitsMs) {
    const count = Math.floor(elapsed / size);
    if (count >= 1)
      return `Synced ${count} ${unit}${count === 1 ? "" : "s"} ago`;
  }
  return "Synced just now";
}

/** The status line shown next to a provider's connection. */
export function describeSourceFacts(
  facts: AccountSourceFacts,
  now: Date,
): string {
  if (facts.installations === 0 && facts.repositories === 0)
    return "No repositories connected";
  const repositories = `${facts.repositories} ${facts.repositories === 1 ? "repository" : "repositories"}`;
  const attention =
    facts.needingAttention === 0
      ? ""
      : facts.needingAttention === 1
        ? " · 1 connection needs attention"
        : ` · ${facts.needingAttention} connections need attention`;
  return `${repositories} · ${describeSyncAge(facts.lastSyncedAt, now)}${attention}`;
}
