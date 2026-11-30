import {
  CentralLifecycleFailure,
  copyCentralLifecycleStatus,
  type CentralLifecycleStatus,
} from "./central-lifecycle";

export interface CentralLifecycleObservation {
  readonly status: CentralLifecycleStatus;
  readonly expiresAt: Date;
  valid(): boolean;
}

export interface CentralLifecycleClock {
  monotonicMilliseconds(): number;
  wallMilliseconds(): number;
}

/**
 * Both limits come from the owning reviewed construction; no deployment default is supplied.
 * The 60-second ceiling is the existing Identity public consumer-status policy bound,
 * pinned at 5b51856e / consumer-status.ts blob 8ca0239d; it is not a chosen deployment age.
 */
export interface CentralLifecycleTimingPolicy {
  readonly maximumStatusAgeMilliseconds: number;
  readonly clockUncertaintyMilliseconds: number;
}

/**
 * Capture the original request budget once. Transaction waits and retries consume it;
 * neither another getter nor a later wall-clock read can restart the observation.
 */
export function observeCentralLifecycleStatus(
  input: CentralLifecycleStatus,
  requestStarted: number,
  clock: CentralLifecycleClock,
  policy: CentralLifecycleTimingPolicy,
): CentralLifecycleObservation {
  const status = copyCentralLifecycleStatus(input);
  const maximum = policy.maximumStatusAgeMilliseconds;
  const uncertainty = policy.clockUncertaintyMilliseconds;
  const received = clock.monotonicMilliseconds();
  const wall = clock.wallMilliseconds();
  const age = status.validUntil.getTime() - status.observedAt.getTime();
  if (
    !Number.isSafeInteger(maximum) ||
    maximum <= 0 ||
    maximum > 60_000 ||
    !Number.isSafeInteger(uncertainty) ||
    uncertainty < 0 ||
    uncertainty >= maximum ||
    !Number.isFinite(requestStarted) ||
    !Number.isFinite(received) ||
    received < requestStarted ||
    !Number.isSafeInteger(wall) ||
    wall <= 0 ||
    age <= uncertainty ||
    age > maximum ||
    status.observedAt.getTime() > wall + uncertainty
  )
    throw new CentralLifecycleFailure("invalid-evidence");
  const deadline = requestStarted + age - uncertainty;
  const absolute = status.validUntil.getTime() - uncertainty;
  const valid = (): boolean => {
    const current = clock.monotonicMilliseconds();
    const currentWall = clock.wallMilliseconds();
    return (
      Number.isFinite(current) &&
      current >= received &&
      current < deadline &&
      Number.isSafeInteger(currentWall) &&
      currentWall > 0 &&
      currentWall < absolute
    );
  };
  if (!valid()) throw new CentralLifecycleFailure("expired-status");
  return Object.freeze({ status, expiresAt: new Date(absolute), valid });
}
