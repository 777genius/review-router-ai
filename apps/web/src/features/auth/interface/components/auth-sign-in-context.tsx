"use client";

import { createContext, useContext } from "react";
import type { WebAuthPublicConfiguration } from "../../application/composition";

const AuthSignInConfiguration =
  createContext<WebAuthPublicConfiguration | null>(null);

/** Public navigation capabilities only; this context carries no session authority. */
export function AuthSignInProvider({
  configuration,
  children,
}: {
  readonly configuration: WebAuthPublicConfiguration;
  readonly children: React.ReactNode;
}): React.ReactElement {
  return (
    <AuthSignInConfiguration.Provider value={configuration}>
      {children}
    </AuthSignInConfiguration.Provider>
  );
}

export function useAuthSignInConfiguration(): WebAuthPublicConfiguration {
  const configuration = useContext(AuthSignInConfiguration);
  if (configuration === null)
    throw new Error("auth_signin_configuration_unavailable");
  return configuration;
}
