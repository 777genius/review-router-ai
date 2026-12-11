import type { CentralSessionAuthorityPort } from "../application/ports/central-session-authority-port";

interface CentralSessionRuntime {
  readonly configuration: string;
  readonly authority: CentralSessionAuthorityPort;
}

/**
 * Process-wide slot for the one live authority. A module-level variable is not
 * enough: a bundler may inline this leaf into each server bundle (the default
 * Turbopack build does for the auth route and the RSC pages), which would give
 * every bundle its own empty authority, and RSC reads would then never see a
 * session admitted by the route.
 */
const runtimeSlot = Symbol.for(
  "@reviewrouter/features-auth/native/central-session-runtime",
);

type RuntimeHost = typeof globalThis & {
  readonly [runtimeSlot]?: CentralSessionRuntime;
};

/**
 * The public native leaf is emitted JavaScript with no runtime imports. Every
 * copy of it in one Node process shares the same authority through
 * `runtimeSlot`. A process restart loses live authority; SQL rows never
 * reconstruct it.
 */
export function prepareCentralSessionRuntime(
  configuration: string,
  createAuthority: () => CentralSessionAuthorityPort,
): CentralSessionAuthorityPort {
  if (!/^[a-f0-9]{64}$/.test(configuration))
    throw new Error("central_session_configuration_identity_invalid");
  const runtime = (globalThis as RuntimeHost)[runtimeSlot];
  if (runtime !== undefined) {
    if (runtime.configuration !== configuration)
      throw new Error("central_session_configuration_changed");
    return runtime.authority;
  }
  const authority = createAuthority();
  // Fixed for the life of the process: neither writable nor configurable.
  Object.defineProperty(globalThis, runtimeSlot, {
    value: Object.freeze({ configuration, authority }),
  });
  return authority;
}
