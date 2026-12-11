import { authModeFor } from "@reviewrouter/features-auth/auth-mode";
import { authOptions } from "./auth-options";
import type { WebAuthComposition } from "./composition";
import { createNativeWebAuth } from "./native-composition";

/**
 * The one selected Web construction input. The deployment's mode decides the
 * adapter behind the shared composition port: `identity` loads the central
 * composition on demand, so a `native` (self-hosted) deployment never loads
 * Identity modules. A disposable central TEST build replaces only this module
 * with a reviewed, hash-guarded construction using real ports.
 */
export const webAuth: WebAuthComposition =
  authModeFor(process.env) === "identity"
    ? (await import("./central-auth-deployment")).webAuth
    : createNativeWebAuth(authOptions);
