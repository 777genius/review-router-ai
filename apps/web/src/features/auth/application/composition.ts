import type { Session } from "next-auth";
import type { NextRequest } from "next/server";
import type {
  CentralSessionRead,
  CentralSessionUse,
} from "@reviewrouter/features-auth/central-session";
import type { AuthEnvironmentStatus } from "./auth-env";
import type { AuthRouteContext } from "./auth-route";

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
      readonly adoption?: boolean;
      readonly brokerHints: Readonly<{
        github?: string;
        gitlab?: string;
        google?: string;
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
}
