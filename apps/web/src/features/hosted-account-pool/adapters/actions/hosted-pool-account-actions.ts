"use server";

import { randomUUID } from "node:crypto";
import {
  CodexDeviceAuthGateway,
  PrismaHostedCodexDeviceLoginStore,
  type HostedAccountSafeSummary,
} from "@reviewrouter/features-hosted-account-pool";
import { getPrisma } from "../../../../platform/database/prisma";
import {
  readFormString,
  readNonNegativeInteger,
} from "../../../dashboard-mutations/application/dashboard-action-form-readers";
import { safeDashboardErrorCode } from "../../../dashboard-mutations/application/dashboard-error-codes";
import {
  changeHostedPoolAccountState,
  importHostedPoolAccount,
  removeHostedPoolAccount,
  pollHostedPoolDeviceLogin,
  startHostedPoolDeviceLogin,
  type HostedPoolDeviceLoginDependencies,
} from "../server/hosted-pool-dashboard";
import { createHostedPoolDashboardMutationDependencies } from "../server/hosted-pool-dashboard-dependencies";
import { revalidateDashboard } from "../../../dashboard-navigation/adapters/server/dashboard-mutation-navigation";

export async function importHostedPoolAccountClientAction(
  formData: FormData,
): Promise<{ readonly params: Record<string, string> }> {
  const workspaceId = readFormString(formData, "workspaceId");
  const file = formData.get("authJson");
  let authJson = new Uint8Array();
  try {
    await importHostedPoolAccount(
      {
        workspaceId,
        label: readFormString(formData, "label"),
        priority: readNonNegativeInteger(formData, "priority"),
        authJson: async () => {
          if (!(file instanceof File))
            throw new Error("hosted_account_auth_file_invalid");
          authJson = new Uint8Array(await file.arrayBuffer());
          return authJson;
        },
      },
      createHostedPoolDashboardMutationDependencies(),
    );
    revalidateDashboard();
    return {
      params: {
        notice: "hosted_pool_account_added",
        workspace: workspaceId,
        section: "setup",
      },
    };
  } catch (error) {
    return {
      params: {
        error: safeDashboardErrorCode(error),
        workspace: workspaceId,
        section: "setup",
      },
    };
  } finally {
    authJson.fill(0);
  }
}

export async function startHostedPoolDeviceLoginClientAction(
  formData: FormData,
): Promise<
  | {
      readonly ok: true;
      readonly loginId: string;
      readonly userCode: string;
      readonly verificationUrl: string;
      readonly expiresAt: string;
      readonly intervalSeconds: number;
    }
  | { readonly ok: false; readonly params: Record<string, string> }
> {
  const workspaceId = readFormString(formData, "workspaceId");
  try {
    const started = await startHostedPoolDeviceLogin(
      {
        workspaceId,
        label: readFormString(formData, "label"),
        priority: readNonNegativeInteger(formData, "priority"),
        ...(formData.get("accountId") !== null
          ? {
              reconnectTarget: {
                accountId: readFormString(formData, "accountId"),
                expectedGeneration: readNonNegativeInteger(
                  formData,
                  "expectedGeneration",
                ),
                expectedHealthVersion: readNonNegativeInteger(
                  formData,
                  "expectedHealthVersion",
                ),
              },
            }
          : {}),
      },
      createHostedPoolDeviceLoginDependencies(),
    );
    return { ok: true, ...started };
  } catch (error) {
    return {
      ok: false,
      params: {
        error: safeDashboardErrorCode(error),
        workspace: workspaceId,
        section: "setup",
      },
    };
  }
}

export async function pollHostedPoolDeviceLoginClientAction(
  formData: FormData,
): Promise<
  | {
      readonly ok: true;
      readonly status: "pending";
      readonly loginId: string;
      readonly userCode: string;
      readonly verificationUrl: string;
      readonly expiresAt: string;
    }
  | {
      readonly ok: true;
      readonly status: "imported";
      readonly account?: HostedAccountSafeSummary;
      readonly params: Record<string, string>;
    }
  | { readonly ok: false; readonly params: Record<string, string> }
> {
  const workspaceId = readFormString(formData, "workspaceId");
  try {
    const polled = await pollHostedPoolDeviceLogin(
      {
        workspaceId,
        loginId: readFormString(formData, "loginId"),
      },
      createHostedPoolDeviceLoginDependencies(),
    );
    if (polled.status === "imported") {
      revalidateDashboard();
      return {
        ok: true,
        status: "imported",
        ...(polled.account ? { account: polled.account } : {}),
        params: {
          notice: "hosted_pool_account_added",
          workspace: workspaceId,
          section: "setup",
        },
      };
    }
    return { ok: true, ...polled };
  } catch (error) {
    return {
      ok: false,
      params: {
        error: safeDashboardErrorCode(error),
        workspace: workspaceId,
        section: "setup",
      },
    };
  }
}

export async function setHostedPoolAccountStateClientAction(
  formData: FormData,
): Promise<{ readonly params: Record<string, string> }> {
  const workspaceId = readFormString(formData, "workspaceId");
  try {
    const state = readFormString(formData, "state");
    if (state !== "healthy" && state !== "paused")
      throw new Error("hosted_account_state_invalid");
    await changeHostedPoolAccountState(
      {
        workspaceId,
        accountId: readFormString(formData, "accountId"),
        state,
        expectedVersion: readNonNegativeInteger(formData, "expectedVersion"),
      },
      createHostedPoolDashboardMutationDependencies(),
    );
    revalidateDashboard();
    return {
      params: {
        notice:
          state === "paused"
            ? "hosted_pool_account_paused"
            : "hosted_pool_account_resumed",
        workspace: workspaceId,
        section: "setup",
      },
    };
  } catch (error) {
    return {
      params: {
        error: safeDashboardErrorCode(error),
        workspace: workspaceId,
        section: "setup",
      },
    };
  }
}

export async function removeHostedPoolAccountClientAction(
  formData: FormData,
): Promise<{ readonly params: Record<string, string> }> {
  const workspaceId = readFormString(formData, "workspaceId");
  try {
    await removeHostedPoolAccount(
      {
        workspaceId,
        accountId: readFormString(formData, "accountId"),
        expectedVersion: readNonNegativeInteger(formData, "expectedVersion"),
      },
      createHostedPoolDashboardMutationDependencies(),
    );
    revalidateDashboard();
    return {
      params: {
        notice: "hosted_pool_account_removed",
        workspace: workspaceId,
        section: "setup",
      },
    };
  } catch (error) {
    return {
      params: {
        error: safeDashboardErrorCode(error),
        workspace: workspaceId,
        section: "setup",
      },
    };
  }
}

function createHostedPoolDeviceLoginDependencies(): HostedPoolDeviceLoginDependencies {
  return {
    ...createHostedPoolDashboardMutationDependencies(),
    deviceLoginStore: new PrismaHostedCodexDeviceLoginStore(
      getPrisma() as unknown as ConstructorParameters<
        typeof PrismaHostedCodexDeviceLoginStore
      >[0],
    ),
    deviceAuth: new CodexDeviceAuthGateway({
      fetch: globalThis.fetch.bind(globalThis),
    }),
    createLoginId: () => randomUUID(),
  };
}
