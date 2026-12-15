import type { Session } from "next-auth";
import type { NextRequest } from "next/server";
import type {
  CentralSessionRead,
  CentralSessionUse,
} from "@reviewrouter/features-auth/central-session";
import type { AuthRouteContext } from "./auth-route";

/** Whether the selected sign-in mode has the configuration it needs. */
export type AuthEnvironmentStatus = {
  readonly configured: boolean;
  readonly missing: readonly string[];
};

export type WebAuthSession = {
  readonly session: Session | null;
  readonly sessionId: string | null;
  readonly central: CentralSessionRead | null;
  readonly authority: CentralSessionUse | null;
};

export type WebAuthPublicConfiguration =
  | {
      readonly kind: "native";
      readonly github: boolean;
      readonly gitlab: boolean;
    }
  | {
      readonly kind: "central";
      readonly provider: "identity";
      readonly brokerHints: Readonly<{
        github?: string;
        gitlab?: string;
      }>;
      readonly accountCreation: "closed" | "automatic";
      /** Hosted Identity pages where the signed-in person manages their account. */
      readonly accountManagement: Readonly<{
        linkedAccounts: string;
        signingIn: string;
        deviceActivity: string;
      }>;
    };

/** Actual Next route and server-session consumers share this selected root. */
export interface WebAuthComposition {
  environment(): AuthEnvironmentStatus;
  publicConfiguration(): WebAuthPublicConfiguration;
  handleRoute(
    request: NextRequest,
    context: AuthRouteContext,
  ): Promise<Response>;
  readSession(): Promise<WebAuthSession>;
  /**
   * Whether the sign-in page may return a signed-out browser to its session
   * without a click. Only page navigations ask; native sign-in never does.
   */
  canSignInSilently(): Promise<boolean>;
}
