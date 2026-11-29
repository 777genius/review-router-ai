import type { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    user?: DefaultSession["user"] & {
      sourceProvider?: "github" | "gitlab" | null;
      sourceInstance?: string | null;
      externalUserId?: string | null;
      sourceLogin?: string | null;
      sourceAvatarUrl?: string | null;
      githubUserId?: string | null;
      githubLogin?: string | null;
      githubAvatarUrl?: string | null;
      gitlabUserId?: string | null;
      gitlabLogin?: string | null;
      gitlabAvatarUrl?: string | null;
    };
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    /** Stable per successful login, distinct from the rolling encoded JWT jti. */
    scmSessionId?: string;
    sourceProvider?: "github" | "gitlab" | null;
    sourceInstance?: string | null;
    externalUserId?: string | null;
    sourceLogin?: string | null;
    sourceAvatarUrl?: string | null;
    githubUserId?: string | null;
    githubLogin?: string | null;
    githubAvatarUrl?: string | null;
    gitlabUserId?: string | null;
    gitlabLogin?: string | null;
    gitlabAvatarUrl?: string | null;
  }
}
