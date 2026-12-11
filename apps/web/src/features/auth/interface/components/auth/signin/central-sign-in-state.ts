import {
  centralSignInErrors,
  type CentralSignInError,
} from "../../../../application/central-auth-configuration";

/**
 * The sign-in page's `error` query value as one of the safe messages. Any
 * other value, including NextAuth's own codes, shows the generic failure.
 */
export function readCentralSignInError(
  error: string | null,
): CentralSignInError | undefined {
  if (error === null || error === "") return undefined;
  return centralSignInErrors.find((known) => known === error) ?? "SignInFailed";
}
