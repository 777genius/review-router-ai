import { expect, it } from "vitest";
import { createLoadSchedule, distribution } from "./load-schedule";

it("offers a full real hour at 80 percent after a separate warm-up cohort", () => {
  const schedule = createLoadSchedule("steady", 0.5);
  expect(schedule.warmup.durationMs).toBe(60_000);
  expect(schedule.warmupArrivals).toHaveLength(24);
  expect(schedule.phases).toEqual([
    {
      name: "steady",
      startsAtMs: 0,
      durationMs: 3_600_000,
      reviewsPerSecond: 0.4,
    },
  ]);
  expect(schedule.measuredArrivals).toHaveLength(1440);
  expect(schedule.measuredArrivals[0]).toEqual({
    index: 24,
    phase: "steady",
    offsetMs: 0,
  });
  expect(schedule.measuredArrivals.at(-1)?.offsetMs).toBe(3_597_500);
  expect(schedule.measurementDurationMs).toBe(3_600_000);
  expect(schedule.offered).toBe(1464);
});

it("returns to 50 percent without resetting the overloaded relay or its work identities", () => {
  const schedule = createLoadSchedule("overload", 0.5);
  const overload = schedule.measuredArrivals.filter(
    (arrival) => arrival.phase === "overload",
  );
  const recovery = schedule.measuredArrivals.filter(
    (arrival) => arrival.phase === "recovery",
  );
  expect(overload).toHaveLength(300);
  expect(overload.at(-1)?.offsetMs).toBe(299_000);
  expect(recovery[0]).toEqual({
    index: 324,
    phase: "recovery",
    offsetMs: 300_000,
  });
  expect(recovery[1]!.offsetMs - recovery[0]!.offsetMs).toBe(4000);
  expect(schedule.measurementDurationMs).toBe(1_200_400);
  const ids = [...schedule.warmupArrivals, ...schedule.measuredArrivals].map(
    (arrival) => arrival.index,
  );
  expect(new Set(ids).size).toBe(schedule.offered);
  expect(ids.at(-1)).toBe(schedule.offered - 1);
});

it("rejects unmeasured rates and bounds the entire finite scenario before allocating fixtures", () => {
  for (const rate of [0, -1, Number.NaN, Number.POSITIVE_INFINITY])
    expect(() => createLoadSchedule("steady", rate)).toThrow(
      "relay_load_invalid_baseline_rate",
    );
  expect(() => createLoadSchedule("steady", 10)).toThrow(
    "relay_load_schedule_exceeds_fixture_bound",
  );
});

it("reports sample counts and unavailable percentiles without inventing zero latency", () => {
  expect(distribution([null])).toEqual({
    samples: 0,
    p50: null,
    p95: null,
    p99: null,
  });
  expect(distribution([100, 1, null, 4, 2, 3])).toEqual({
    samples: 5,
    p50: 3,
    p95: 100,
    p99: 100,
  });
});
