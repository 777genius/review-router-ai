import type { CentralSessionAuthorityPort } from "../application/ports/central-session-authority-port";

interface CentralSessionRuntime {
  readonly configuration: string;
  readonly authority: CentralSessionAuthorityPort;
}

let runtime: CentralSessionRuntime | undefined;

/**
 * The public native leaf is emitted JavaScript with no runtime imports.
 * The reviewed Next mapping targets only this leaf. Runtime qualification must
 * establish the same Node module identity across route and RSC bundles. A process
 * restart loses live authority; SQL rows never reconstruct it.
 */
export function prepareCentralSessionRuntime(
  configuration: string,
  createAuthority: () => CentralSessionAuthorityPort,
): CentralSessionAuthorityPort {
  if (!/^[a-f0-9]{64}$/.test(configuration))
    throw new Error("central_session_configuration_identity_invalid");
  if (runtime !== undefined) {
    if (runtime.configuration !== configuration)
      throw new Error("central_session_configuration_changed");
    return runtime.authority;
  }
  const authority = createAuthority();
  runtime = Object.freeze({ configuration, authority });
  return authority;
}
