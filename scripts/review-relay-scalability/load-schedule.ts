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
  const offered = [warmup, ...phases].reduce(
    (count, phase) =>
      count + Math.ceil((phase.durationMs * phase.reviewsPerSecond) / 1000),
    0,
  );
  if (offered > maximumScheduledReviews)
    throw new Error("relay_load_schedule_exceeds_fixture_bound");
  let index = 0;
  const arrivals = (phase: LoadPhase): ScheduledReview[] =>
    Array.from(
      {
        length: Math.ceil((phase.durationMs * phase.reviewsPerSecond) / 1000),
      },
      (_, ordinal) => ({
        index: index++,
        phase: phase.name,
        offsetMs: phase.startsAtMs + (ordinal * 1000) / phase.reviewsPerSecond,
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

export function distribution(values: readonly (number | null)[]) {
  const sorted = values
    .filter((value): value is number => value !== null)
    .sort((a, b) => a - b);
  const at = (p: number) =>
    sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)] ?? null;
  return { samples: sorted.length, p50: at(0.5), p95: at(0.95), p99: at(0.99) };
}
