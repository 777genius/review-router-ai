/**
 * Sends a page whose session has ended through sign-in and back to itself. The
 * short Identity session ends while a page stays open, so a 401 read means
 * "signed out", not lost access. The sign-in page validates the destination
 * and returns without a click while Identity's SSO session lives.
 */
export function returnThroughSignIn(): void {
  const { pathname, search } = window.location;
  // Replace: Back must not restore a page whose private data was dropped.
  window.location.replace(
    "/auth/signin?" +
      new URLSearchParams({ callbackUrl: pathname + search }).toString(),
  );
}
