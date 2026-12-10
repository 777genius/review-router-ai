/**
 * Sign-in page `error` value for a completed Identity sign-in that has no
 * linked ReviewRouter account. Only then does the page offer to link an
 * existing account or create a new one.
 */
export const centralAccountNotLinkedError = "AccountNotLinked";

/**
 * What the central sign-in page shows. The query values are display hints
 * only: every action still passes the server's admission, CSRF and
 * destination checks.
 */
export type CentralSignInState =
  | { readonly kind: "sign-in"; readonly notice?: "failed" }
  | {
      readonly kind: "choose-account";
      readonly notice?: "link-failed" | "link-expired";
    }
  | { readonly kind: "finish-link"; readonly adoptionIntent: string };

export function readCentralSignInState(input: {
  readonly error: string | null;
  readonly adoption: string | null;
  readonly adoptionIntent: string | null;
  readonly adoptionEnabled: boolean;
}): CentralSignInState {
  if (
    input.adoption === "ready" &&
    input.adoptionEnabled &&
    input.adoptionIntent !== null &&
    /^[0-9a-f]{64}$/u.test(input.adoptionIntent)
  )
    return { kind: "finish-link", adoptionIntent: input.adoptionIntent };
  if (input.adoption === "restart")
    return { kind: "choose-account", notice: "link-expired" };
  if (input.adoption === "unavailable")
    return { kind: "choose-account", notice: "link-failed" };
  if (input.error === centralAccountNotLinkedError)
    return { kind: "choose-account" };
  if (input.error !== null && input.error !== "")
    return { kind: "sign-in", notice: "failed" };
  return { kind: "sign-in" };
}
