/** Read one own data field without invoking getters or traversing causes. */
export function ownErrorData(value: unknown, key: string): unknown {
  if (value === null || typeof value !== "object") return undefined;
  try {
    return Object.getOwnPropertyDescriptor(value, key)?.value;
  } catch {
    return undefined;
  }
}

/** A diagnostic must never replace the result of the observed operation. */
export function bestEffortDiagnostic(write: () => unknown): void {
  try {
    const result = write();
    // The contract is synchronous. Defensively consume an accidental native
    // Promise rejection without awaiting it or evaluating an arbitrary `then`.
    if (result !== null && typeof result === "object") {
      Promise.prototype.then.call(result, undefined, () => undefined);
    }
  } catch {
    // No fallback log: a failing sink must not create a recursive failure.
  }
}
