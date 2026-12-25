// Local sign-in generations, never provider tokens or identity claims.
const nativeConsentSessionId =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const centralConsentSessionId = /^c[0-9a-z]{24}$/u;

export function isNativeConsentSessionId(value: unknown): value is string {
  return typeof value === "string" && nativeConsentSessionId.test(value);
}

export function isCentralConsentSessionId(value: unknown): value is string {
  return typeof value === "string" && centralConsentSessionId.test(value);
}

/** The product actor is independent of the provider used for sign-in. */
export interface ScmConsentActor {
  readonly userId: string;
  readonly sessionId: string;
  /** Central proof belongs to the live session reader, never persisted. */
  readonly centralAuthorityValid?: () => boolean;
}

export function hasLiveScmConsentAuthority(actor: ScmConsentActor): boolean {
  if (isNativeConsentSessionId(actor.sessionId)) return true;
  if (!isCentralConsentSessionId(actor.sessionId)) return false;
  try {
    return actor.centralAuthorityValid?.() === true;
  } catch {
    return false;
  }
}

export function sameScmConsentGeneration(
  expected: ScmConsentActor,
  current: ScmConsentActor | null,
): boolean {
  return (
    current !== null &&
    current.userId === expected.userId &&
    current.sessionId === expected.sessionId
  );
}
