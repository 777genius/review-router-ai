import { describe, expect, it } from "vitest";
import {
  CentralLifecycleFailure,
  compareCentralLifecycleCounters,
  copyCentralLifecycleEvent,
  copyCentralLifecycleScope,
  copyCentralLifecycleStatus,
} from "../domain/central-lifecycle";
import { observeCentralLifecycleStatus } from "../domain/central-lifecycle-observation";
import {
  lifecycleUnitEvent,
  lifecycleUnitScope,
  lifecycleUnitStatus,
} from "./central-lifecycle-unit-facts";

describe("ordinary central lifecycle immutable evidence", () => {
  it("reads each event scalar once and clones caller-owned timestamps", () => {
    const input = lifecycleUnitEvent();
    let reads = 0;
    Object.defineProperty(input, "accountRevision", {
      get: () => {
        reads += 1;
        return 1n;
      },
    });
    const copied = copyCentralLifecycleEvent(input);
    input.occurredAt.setTime(500_000);
    Reflect.set(input, "consumerId", "other-consumer");
    expect(reads).toBe(1);
    expect(copied.accountRevision).toBe(1n);
    expect(copied.consumerId).toBe(lifecycleUnitScope.consumerId);
    expect(copied.occurredAt.getTime()).toBe(100_000);
    expect(Object.isFrozen(copied)).toBe(true);
  });

  it("copies all status cuts before caller-owned Date internals can change", () => {
    const input = lifecycleUnitStatus();
    const copied = copyCentralLifecycleStatus(input);
    input.authenticationCutoff.setTime(200_000);
    input.reattachmentCutoff.setTime(200_000);
    input.observedAt.setTime(200_000);
    input.validUntil.setTime(900_000);
    Reflect.set(input, "eligibility", "closed");
    expect(copied.eligibility).toBe("active");
    expect(copied.authenticationCutoff.getTime()).toBe(0);
    expect(copied.reattachmentCutoff.getTime()).toBe(0);
    expect(copied.observedAt.getTime()).toBe(100_000);
    expect(copied.validUntil.getTime()).toBe(101_000);
  });

  it("rejects unsupported envelope identities, counters and timestamp values", () => {
    for (const input of [
      { ...lifecycleUnitEvent(), accountId: "unscoped" },
      { ...lifecycleUnitEvent(), consumerId: " different " },
      { ...lifecycleUnitEvent(), accountRevision: 0n },
      { ...lifecycleUnitEvent(), securityEpoch: 9_223_372_036_854_775_808n },
      { ...lifecycleUnitEvent(), occurredAt: new Date(Number.NaN) },
    ])
      expect(() => copyCentralLifecycleEvent(input)).toThrow(
        CentralLifecycleFailure,
      );
    expect(() =>
      copyCentralLifecycleScope({ ...lifecycleUnitScope, consumerId: "" }),
    ).toThrow(CentralLifecycleFailure);
  });

  it("permits skipped recipient revisions but refuses contradictory or regressed counters", () => {
    const current = {
      accountRevision: 5n,
      securityEpoch: 3n,
      attachmentGeneration: 2n,
    };
    expect(
      compareCentralLifecycleCounters(
        { accountRevision: 9n, securityEpoch: 4n, attachmentGeneration: 2n },
        current,
      ),
    ).toBe(1);
    expect(
      compareCentralLifecycleCounters(
        { accountRevision: 2n, securityEpoch: 2n, attachmentGeneration: 1n },
        current,
      ),
    ).toBe(-1);
    for (const incoming of [
      { ...current, securityEpoch: 4n },
      { ...current, accountRevision: 6n, securityEpoch: 2n },
      { ...current, accountRevision: 4n, attachmentGeneration: 3n },
    ])
      expect(() => compareCentralLifecycleCounters(incoming, current)).toThrow(
        "counter-conflict",
      );
  });

  it("subtracts the original request and uncertainty budgets before any SQL wait", () => {
    let monotonic = 600;
    const observation = observeCentralLifecycleStatus(
      lifecycleUnitStatus(),
      100,
      {
        monotonicMilliseconds: () => monotonic,
        wallMilliseconds: () => 100_500,
      },
      {
        maximumStatusAgeMilliseconds: 1_000,
        clockUncertaintyMilliseconds: 100,
      },
    );
    expect(observation.expiresAt.getTime()).toBe(100_900);
    expect(observation.valid()).toBe(true);
    monotonic = 999;
    expect(observation.valid()).toBe(true);
    monotonic = 1_000;
    expect(observation.valid()).toBe(false);
  });

  it("cannot renew the captured deadline by mutating exposed dates or timing configuration", () => {
    let monotonic = 200;
    const input = lifecycleUnitStatus();
    const policy = {
      maximumStatusAgeMilliseconds: 1_000,
      clockUncertaintyMilliseconds: 100,
    };
    const observation = observeCentralLifecycleStatus(
      input,
      100,
      {
        monotonicMilliseconds: () => monotonic,
        wallMilliseconds: () => 100_500,
      },
      policy,
    );
    input.validUntil.setTime(900_000);
    observation.status.validUntil.setTime(900_000);
    observation.expiresAt.setTime(900_000);
    policy.maximumStatusAgeMilliseconds = 60_000;
    monotonic = 1_000;
    expect(observation.valid()).toBe(false);
  });

  it("rejects an already-consumed request budget and a regressed or expired live clock", () => {
    expect(() =>
      observeCentralLifecycleStatus(
        lifecycleUnitStatus(),
        100,
        {
          monotonicMilliseconds: () => 1_000,
          wallMilliseconds: () => 100_500,
        },
        {
          maximumStatusAgeMilliseconds: 1_000,
          clockUncertaintyMilliseconds: 100,
        },
      ),
    ).toThrow("expired-status");
    let monotonic = 200;
    let wall = 100_500;
    const observation = observeCentralLifecycleStatus(
      lifecycleUnitStatus(),
      100,
      {
        monotonicMilliseconds: () => monotonic,
        wallMilliseconds: () => wall,
      },
      {
        maximumStatusAgeMilliseconds: 1_000,
        clockUncertaintyMilliseconds: 100,
      },
    );
    monotonic = 199;
    expect(observation.valid()).toBe(false);
    monotonic = 200;
    wall = 100_900;
    expect(observation.valid()).toBe(false);
  });

  it("requires explicit bounded public timing policy instead of inventing a deployment default", () => {
    for (const policy of [
      { maximumStatusAgeMilliseconds: 0, clockUncertaintyMilliseconds: 0 },
      { maximumStatusAgeMilliseconds: 60_001, clockUncertaintyMilliseconds: 0 },
      {
        maximumStatusAgeMilliseconds: 1_000,
        clockUncertaintyMilliseconds: 1_000,
      },
      { maximumStatusAgeMilliseconds: 1_000, clockUncertaintyMilliseconds: -1 },
    ])
      expect(() =>
        observeCentralLifecycleStatus(
          lifecycleUnitStatus(),
          100,
          {
            monotonicMilliseconds: () => 200,
            wallMilliseconds: () => 100_500,
          },
          policy,
        ),
      ).toThrow("invalid-evidence");
  });
});
