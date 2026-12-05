import { expect, it } from "vitest";
import { createReviewRunGatewayCapacity } from "./review-run-gateway-capacity";

it("integrates overlapping slot ownership independently of snapshot frequency", () => {
  let now = 100;
  const capacity = createReviewRunGatewayCapacity(() => now);
  capacity.set("inFlight", 1);
  now = 110;
  capacity.set("inFlight", 3);
  now = 120;

  const during = capacity.snapshot();
  expect(during.elapsedMs).toBe(20);
  expect(during.resources.inFlight).toEqual({
    current: 3,
    peak: 3,
    slotMs: 40,
  });
  expect(capacity.snapshot()).toEqual(during);

  now = 130;
  capacity.set("inFlight", 1);
  now = 150;
  capacity.set("inFlight", 0);

  // Ten ms with one owner, twenty with three, then twenty with one.
  const drained = capacity.snapshot();
  expect(drained.elapsedMs).toBe(50);
  expect(drained.resources.inFlight).toEqual({
    current: 0,
    peak: 3,
    slotMs: 90,
  });
  now = 160;
  expect(capacity.snapshot().resources.inFlight).toEqual(
    drained.resources.inFlight,
  );
  expect(capacity.snapshot().elapsedMs).toBe(60);
});

it("keeps retained sessions and overlapping pending cleanup separate from active requests", () => {
  let now = 0;
  const capacity = createReviewRunGatewayCapacity(() => now);
  capacity.set("inFlight", 2);
  capacity.set("sessions", 1);
  capacity.increment("pendingCleanup", 1);

  now = 5;
  capacity.increment("pendingCleanup", 1);
  now = 10;
  capacity.set("inFlight", 0);
  capacity.increment("pendingCleanup", -1);
  now = 15;
  capacity.increment("pendingCleanup", -1);
  now = 20;

  const snapshot = capacity.snapshot();
  expect(snapshot.resources.inFlight).toEqual({
    current: 0,
    peak: 2,
    slotMs: 20,
  });
  expect(snapshot.resources.sessions).toEqual({
    current: 1,
    peak: 1,
    slotMs: 20,
  });
  expect(snapshot.resources.pendingCleanup).toEqual({
    current: 0,
    peak: 2,
    slotMs: 20,
  });
  expect(snapshot.resources.cleanup).toEqual({
    current: 0,
    peak: 0,
    slotMs: 0,
  });
});

it("returns detached frozen numeric snapshots with fixed resource and refusal keys", () => {
  let now = 0;
  const capacity = createReviewRunGatewayCapacity(() => now);
  capacity.set("sessions", 1);
  const first = capacity.snapshot();

  expect(Object.keys(first).sort()).toEqual([
    "elapsedMs",
    "refusals",
    "resources",
  ]);
  expect(Object.keys(first.resources).sort()).toEqual([
    "cleanup",
    "cleanupWaiting",
    "closeAuthority",
    "closing",
    "inFlight",
    "ingress",
    "pendingCleanup",
    "sessions",
    "unrestoredClose",
  ]);
  expect(Object.keys(first.refusals).sort()).toEqual([
    "close_authority",
    "in_flight",
    "ingress",
    "sessions",
  ]);
  expect(Object.isFrozen(first)).toBe(true);
  expect(Object.isFrozen(first.resources)).toBe(true);
  expect(Object.isFrozen(first.refusals)).toBe(true);
  for (const resource of Object.values(first.resources)) {
    expect(Object.isFrozen(resource)).toBe(true);
    expect(Object.keys(resource)).toEqual(["current", "peak", "slotMs"]);
    expect(Object.values(resource).every(Number.isFinite)).toBe(true);
  }
  expect(() =>
    Object.assign(first.resources.sessions, { current: 99 }),
  ).toThrow(TypeError);

  now = 10;
  capacity.set("sessions", 0);
  capacity.refuse("sessions");
  expect(first.resources.sessions).toEqual({ current: 1, peak: 1, slotMs: 0 });
  expect(first.refusals.sessions).toBe(0);
  expect(capacity.snapshot().resources.sessions).toEqual({
    current: 0,
    peak: 1,
    slotMs: 10,
  });
});

it("counts refusal attempts without acquiring slots or sharing state between relays", () => {
  let now = 0;
  const first = createReviewRunGatewayCapacity(() => now);
  const second = createReviewRunGatewayCapacity(() => now);
  first.refuse("ingress");
  first.refuse("ingress");
  first.refuse("sessions");
  second.refuse("in_flight");
  second.refuse("close_authority");
  now = 10;

  expect(first.snapshot().refusals).toEqual({
    ingress: 2,
    in_flight: 0,
    sessions: 1,
    close_authority: 0,
  });
  expect(second.snapshot().refusals).toEqual({
    ingress: 0,
    in_flight: 1,
    sessions: 0,
    close_authority: 1,
  });
  for (const capacity of [first, second]) {
    const snapshot = capacity.snapshot();
    expect(snapshot.elapsedMs).toBe(10);
    for (const resource of Object.values(snapshot.resources))
      expect(resource).toEqual({ current: 0, peak: 0, slotMs: 0 });
  }
});
