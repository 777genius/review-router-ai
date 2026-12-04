import { expect, it } from "vitest";
import {
  createLoadSchedule,
  distribution,
  offersWithinPhase,
  waitForScheduledTime,
} from "./load-schedule";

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

it("keeps rounded offers strictly inside their phase and totals the emitted arrivals", () => {
  const schedule = createLoadSchedule("overload", 128 / 600);
  const overload = schedule.measuredArrivals.filter(
    (arrival) => arrival.phase === "overload",
  );
  expect(overload).toHaveLength(128);
  for (const phase of [schedule.warmup, ...schedule.phases]) {
    const arrivals =
      phase.name === "warmup"
        ? schedule.warmupArrivals
        : schedule.measuredArrivals.filter(
            (arrival) => arrival.phase === phase.name,
          );
    expect(
      arrivals.every(
        (arrival) =>
          arrival.offsetMs >= phase.startsAtMs &&
          arrival.offsetMs < phase.startsAtMs + phase.durationMs,
      ),
    ).toBe(true);
  }
  const all = [...schedule.warmupArrivals, ...schedule.measuredArrivals];
  expect(schedule.offered).toBe(all.length);
  expect(all.map((arrival) => arrival.index)).toEqual(
    all.map((_, index) => index),
  );
});

it("rejects overload offers in recovery even when phase p95 lag passes", () => {
  const phase = createLoadSchedule("overload", 0.5).phases[0]!;
  const start = 1000;
  const rows = Array.from({ length: 300 }, (_, index) => ({
    phase: "overload",
    offeredAt: start + index * 1000,
  }));
  expect(offersWithinPhase(rows, phase, start)).toBe(true);
  for (const row of rows.slice(-10)) row.offeredAt = start + 302_000;
  expect(
    distribution(rows.map((row, index) => row.offeredAt - start - index * 1000))
      .p95,
  ).toBe(0);
  expect(offersWithinPhase(rows, phase, start)).toBe(false);
  expect(
    offersWithinPhase(
      [{ phase: "overload", offeredAt: start + 300_000 }],
      phase,
      start,
    ),
  ).toBe(false);
});

it.each(["steady", "recovery"] as const)(
  "requires every %s offer inside its phase even when p95 lag passes, while allowing later drain",
  (name) => {
    const schedule = createLoadSchedule(
      name === "steady" ? "steady" : "overload",
      0.5,
    );
    const phase = schedule.phases.find((row) => row.name === name)!;
    const start = 1000;
    const phaseEnd = start + phase.startsAtMs + phase.durationMs;
    const rows = schedule.measuredArrivals
      .filter((row) => row.phase === name)
      .map((row) => ({
        phase: row.phase,
        scheduledAt: start + row.offsetMs,
        offeredAt: start + row.offsetMs,
        publishedAt: phaseEnd + 10_000,
        endedAt: phaseEnd + 10_100,
      }));
    expect(offersWithinPhase(rows, phase, start)).toBe(true);
    const late = rows.map((row, index) =>
      index === rows.length - 1 ? { ...row, offeredAt: phaseEnd } : row,
    );
    expect(
      distribution(late.map((row) => row.offeredAt - row.scheduledAt)).p95,
    ).toBe(0);
    expect(offersWithinPhase(late, phase, start)).toBe(false);
    expect(
      offersWithinPhase(
        [
          { ...rows[0]!, offeredAt: start + phase.startsAtMs - 1 },
          ...rows.slice(1),
        ],
        phase,
        start,
      ),
    ).toBe(false);
  },
);

it("rechecks an early timer wake before offering the first recovery review", async () => {
  const phase = createLoadSchedule("overload", 0.1605426439255561).phases[1]!;
  const start = 78337.065313;
  const scheduledAt = start + phase.startsAtMs;
  let now = scheduledAt - 10;
  let wakeups = 0;
  await waitForScheduledTime(
    scheduledAt,
    () => now,
    async (delayMs) => {
      expect(delayMs).toBeGreaterThan(0);
      expect(Number.isInteger(delayMs)).toBe(true);
      now = ++wakeups === 1 ? 378336.031955 : now + delayMs;
    },
  );
  expect(wakeups).toBeGreaterThan(1);
  expect(now).toBeGreaterThanOrEqual(scheduledAt);
  expect(
    offersWithinPhase([{ phase: "recovery", offeredAt: now }], phase, start),
  ).toBe(true);
});

it("keeps the original scheduled time after an overslept timer", async () => {
  let now = 100;
  let wakeups = 0;
  await waitForScheduledTime(
    110.25,
    () => now,
    async () => {
      wakeups++;
      now = 120;
    },
  );
  expect(wakeups).toBe(1);
  expect(now).toBe(120);
});

it("does not delay arrivals whose absolute scheduled time has already passed", async () => {
  await waitForScheduledTime(
    100,
    () => 101,
    async () => {
      throw new Error("unexpected wait for an already due arrival");
    },
  );
});
