import { createContext } from "react";

export type ManagementScope = "workspace" | "personal";

export const ConnectWorkspaceContext = createContext<{
  workspaceId?: string | undefined;
}>({});
