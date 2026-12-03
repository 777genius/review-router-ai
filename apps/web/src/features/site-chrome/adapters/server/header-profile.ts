import { unstable_rethrow } from "next/navigation";
import { webAuth } from "../../../auth/application/auth-deployment";

export async function loadHeaderProfile(): Promise<{
  readonly signedIn: boolean;
  readonly login: string | null;
  readonly avatarUrl: string | null;
  readonly provider: "github" | "gitlab" | null;
}> {
  try {
    const authenticated = await webAuth.readSession();
    if (authenticated.session !== null && !authenticated.authority?.valid())
      throw new Error("header_session_unavailable");
    const session = authenticated.session;
    return {
      signedIn: Boolean(session?.user),
      login:
        authenticated.central !== null
          ? "Your account"
          : (session?.user?.sourceLogin ?? session?.user?.githubLogin ?? null),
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
