import type { PrismaClient } from "@prisma/client";
import { readPersonalAccountSharingEnabled } from "@reviewrouter/features-provider-accounts/composition";
import {
  PrismaWorkspaceProviderProfileRepository,
  type ProviderProfileWriteOptions,
} from "@reviewrouter/features-review-config/composition";

/** The deployment's trusted composition of provider profile writers. */
export function dashboardProviderProfileWriteOptions(
  env: NodeJS.ProcessEnv = process.env,
): ProviderProfileWriteOptions {
  return {
    operatorWorkspaceId: env.ACCOUNT_GATEWAY_OPERATOR_WORKSPACE_ID,
    personalAccountsEnabled: readPersonalAccountSharingEnabled(env),
  };
}

export function dashboardProviderProfiles(
  prisma: PrismaClient,
): PrismaWorkspaceProviderProfileRepository {
  return new PrismaWorkspaceProviderProfileRepository(
    prisma,
    dashboardProviderProfileWriteOptions(),
  );
}
