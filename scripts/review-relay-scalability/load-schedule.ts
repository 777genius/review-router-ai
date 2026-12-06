export type LoadPhase = Readonly<{
  name: "warmup" | "steady" | "overload" | "recovery";
  startsAtMs: number;
  durationMs: number;
  reviewsPerSecond: number;
}>;

export type ScheduledReview = Readonly<{
  index: number;
  phase: LoadPhase["name"];
  offsetMs: number;
}>;

export const workerTickMs = 200;
export const maximumScheduledReviews = 4096;

/** Finite qualification scenarios from the plan, not a general load generator.
 * Warm-up drains before the measured phases; their offsets start over at zero. */
export function createLoadSchedule(
  mode: "steady" | "overload",
  baselineReviewsPerSecond: number,
) {
  if (
    !Number.isFinite(baselineReviewsPerSecond) ||
    baselineReviewsPerSecond <= 0
  )
    throw new Error("relay_load_invalid_baseline_rate");
  const warmup: LoadPhase = {
    name: "warmup",
    startsAtMs: 0,
    durationMs: 60_000,
    reviewsPerSecond: baselineReviewsPerSecond * 0.8,
  };
  const phases: readonly LoadPhase[] =
    mode === "steady"
      ? [
          {
            name: "steady",
            startsAtMs: 0,
            durationMs: 3_600_000,
            reviewsPerSecond: baselineReviewsPerSecond * 0.8,
          },
        ]
      : [
          {
            name: "overload",
            startsAtMs: 0,
            durationMs: 300_000,
            reviewsPerSecond: baselineReviewsPerSecond * 2,
          },
          {
            name: "recovery",
            startsAtMs: 300_000,
            // Five minutes of excess at mu drains at 0.5 mu in ten minutes.
            // Observe the plan's 1.5x allowance plus two worker ticks.
            durationMs: 900_000 + 2 * workerTickMs,
            reviewsPerSecond: baselineReviewsPerSecond * 0.5,
          },
        ];
  const offsetAt = (phase: LoadPhase, ordinal: number) =>
    phase.startsAtMs + (ordinal * 1000) / phase.reviewsPerSecond;
  const countFor = (phase: LoadPhase) => {
    const count = Math.ceil((phase.durationMs * phase.reviewsPerSecond) / 1000);
    // A rounded product can over-count one offer exactly at the next phase.
    return count > 0 &&
      offsetAt(phase, count - 1) >= phase.startsAtMs + phase.durationMs
      ? count - 1
      : count;
  };
  const offered = [warmup, ...phases].reduce(
    (count, phase) => count + countFor(phase),
    0,
  );
  if (offered > maximumScheduledReviews)
    throw new Error("relay_load_schedule_exceeds_fixture_bound");
  let index = 0;
  const arrivals = (phase: LoadPhase): ScheduledReview[] =>
    Array.from(
      {
        length: countFor(phase),
      },
      (_, ordinal) => ({
        index: index++,
        phase: phase.name,
        offsetMs: offsetAt(phase, ordinal),
      }),
    );
  return {
    warmup,
    phases,
    warmupArrivals: arrivals(warmup),
    measuredArrivals: phases.flatMap(arrivals),
    offered,
    measurementDurationMs:
      phases.at(-1)!.startsAtMs + phases.at(-1)!.durationMs,
  };
}

/** A timer can resolve before a fractional target. Keep the original monotonic
 * deadline so an early wake cannot offer work in the preceding phase. */
export async function waitForScheduledTime(
  scheduledAt: number,
  now: () => number,
  wait: (delayMs: number) => Promise<unknown>,
) {
  let remaining = scheduledAt - now();
  while (remaining > 0) {
    await wait(Math.ceil(remaining));
    remaining = scheduledAt - now();
  }
}

/** A p95 lag bound can hide offers outside any phase. Completion/drain may
 * continue later; only actual offers must stay within the scheduled interval. */
export function offersWithinPhase(
  rows: readonly { phase: string; offeredAt: number }[],
  phase: LoadPhase,
  startedAt: number,
) {
  const selected = rows.filter((row) => row.phase === phase.name);
  const startsAt = startedAt + phase.startsAtMs;
  return (
    selected.length > 0 &&
    selected.every(
      (row) =>
        row.offeredAt >= startsAt &&
        row.offeredAt < startsAt + phase.durationMs,
    )
  );
}

export function distribution(values: readonly (number | null)[]) {
  const sorted = values
    .filter((value): value is number => value !== null)
    .sort((a, b) => a - b);
  const at = (p: number) =>
    sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)] ?? null;
  return { samples: sorted.length, p50: at(0.5), p95: at(0.95), p99: at(0.99) };
}
