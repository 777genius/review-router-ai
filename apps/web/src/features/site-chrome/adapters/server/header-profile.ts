import { unstable_rethrow } from "next/navigation";
import { getDashboardMutationStatus, webAuth } from "../../../auth/server";

export async function loadHeaderProfile(): Promise<{
  readonly signedIn: boolean;
  readonly login: string | null;
  readonly avatarUrl: string | null;
  readonly provider: "github" | "gitlab" | null;
}> {
  try {
    // An Identity session carries no display facts; the local owner supplies them.
    if (webAuth.publicConfiguration().kind === "central") {
      const status = await getDashboardMutationStatus();
      return {
        signedIn: status.signedIn,
        login: status.sourceLogin,
        avatarUrl: status.sourceAvatarUrl,
        provider: status.sourceProvider,
      };
    }
    const authenticated = await webAuth.readSession();
    if (authenticated.session !== null && !authenticated.authority?.valid())
      throw new Error("header_session_unavailable");
    const session = authenticated.session;
    return {
      signedIn: Boolean(session?.user),
      login: session?.user?.sourceLogin ?? session?.user?.githubLogin ?? null,
      avatarUrl:
        session?.user?.sourceAvatarUrl ??
        session?.user?.githubAvatarUrl ??
        null,
      provider: session?.user?.sourceProvider ?? null,
    };
  } catch (error) {
    unstable_rethrow(error);
    return {
      signedIn: false,
      login: null,
      avatarUrl: null,
      provider: null,
    };
  }
}
