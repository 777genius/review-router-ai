import { dashboardSelectionDependencies } from "./dashboard-provider-selections";
import { getPrisma } from "../../../../platform/database/prisma";

export function selectionDependencies(
  input: Omit<Parameters<typeof dashboardSelectionDependencies>[0], "prisma">,
) {
  return dashboardSelectionDependencies({ ...input, prisma: getPrisma() });
}
