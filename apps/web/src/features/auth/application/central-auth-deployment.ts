import { createProductionCentralWebAuth } from "./central-production-composition";

type CentralWebAuth = ReturnType<typeof createProductionCentralWebAuth>;

/**
 * The central composition reads the operator's Identity configuration, so it is
 * constructed on first use at runtime, never while `next build` collects pages.
 */
let selected: CentralWebAuth | undefined;
const current = (): CentralWebAuth =>
  (selected ??= createProductionCentralWebAuth());

// Reflection answers for the real composition, not the empty proxy target.
export const webAuth: CentralWebAuth = new Proxy({} as CentralWebAuth, {
  get(_target, property) {
    // Not a thenable: resolving a promise with this proxy must not construct it.
    if (property === "then") return undefined;
    const instance = current();
    const value = Reflect.get(instance, property, instance);
    return typeof value === "function" ? value.bind(instance) : value;
  },
  has(_target, property) {
    return Reflect.has(current(), property);
  },
  ownKeys() {
    return Reflect.ownKeys(current());
  },
  getOwnPropertyDescriptor(_target, property) {
    const descriptor = Reflect.getOwnPropertyDescriptor(current(), property);
    // A proxy may not report a property missing from its target as fixed.
    return descriptor === undefined
      ? undefined
      : { ...descriptor, configurable: true };
  },
});

let closing: Promise<void> | undefined;

/** Join the process-owned Identity HTTP authority during host shutdown. */
export function closeCentralWebAuth(): Promise<void> {
  closing ??= selected?.close() ?? Promise.resolve();
  return closing;
}

function requestClose(): void {
  void closeCentralWebAuth().catch(() => {
    process.stderr.write('{"webCentralAuth":"shutdown-failure"}\n');
  });
}

process.once("SIGTERM", requestClose);
process.once("SIGINT", requestClose);
