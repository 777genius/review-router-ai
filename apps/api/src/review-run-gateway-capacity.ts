/** Fixed-cardinality, process-local observations. These numbers never grant
 * admission, prove Native closure, or replace the durable dispatch ledger. */
const resourceNames = [
  "ingress",
  "inFlight",
  "sessions",
  "cleanup",
  "cleanupWaiting",
  "closeAuthority",
  "unrestoredClose",
  "pendingCleanup",
  "closing",
] as const;
type Resource = (typeof resourceNames)[number];
type Gauge = { current: number; peak: number; slotMs: number };
type Refusal = "ingress" | "in_flight" | "sessions" | "close_authority";

export function createReviewRunGatewayCapacity(
  now: () => number = () => performance.now(),
) {
  const resources = Object.fromEntries(
    resourceNames.map((name) => [name, { current: 0, peak: 0, slotMs: 0 }]),
  ) as Record<Resource, Gauge>;
  const refusals: Record<Refusal, number> = {
    ingress: 0,
    in_flight: 0,
    sessions: 0,
    close_authority: 0,
  };
  const started = now();
  let observed = started;
  function advance() {
    const current = Math.max(observed, now());
    for (const name of resourceNames)
      resources[name].slotMs += resources[name].current * (current - observed);
    observed = current;
  }
  function set(name: Resource, current: number) {
    advance();
    resources[name].current = current;
    resources[name].peak = Math.max(resources[name].peak, current);
  }
  return Object.freeze({
    set,
    increment: (name: Resource, delta: number) =>
      set(name, resources[name].current + delta),
    // Counts refused attempts, including retries of the same dispatch. Unique
    // work/outcomes belong to the existing ledger, never to a metric label.
    refuse: (reason: Refusal) => {
      refusals[reason]++;
    },
    snapshot: () => {
      advance();
      return Object.freeze({
        elapsedMs: observed - started,
        resources: Object.freeze(
          Object.fromEntries(
            resourceNames.map((name) => [
              name,
              Object.freeze({ ...resources[name] }),
            ]),
          ) as Record<Resource, Readonly<Gauge>>,
        ),
        refusals: Object.freeze({ ...refusals }),
      });
    },
  });
}
