import { authOptions } from "./auth-options";
import { createNativeWebAuth } from "./native-composition";

/**
 * The one selected construction input. A disposable central TEST build replaces
 * only this module with a reviewed, hash-guarded construction using real ports.
 * Production central transport remains gated on the qualified published SDK.
 */
export const webAuth = createNativeWebAuth(authOptions);
