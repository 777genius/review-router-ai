"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useCallback, useTransition } from "react";
import type { ProviderApiKeyRepositoryResult } from "@reviewrouter/features-provider-setup";
import {
  getProviderAuthModeMetadata,
  type ProviderAuthMode,
} from "@reviewrouter/features-review-providers";
import {
  managedApiKeyProviderTypes,
  type ManagedApiKeyAuthMode,
} from "@reviewrouter/features-review-config/workspace-provider-profile";
import type { ProviderListView } from "../../application/provider-list-model";
import type { ProviderSetupView } from "../../application/provider-setup-model";
import { checkProviderRepositorySecretClientAction } from "../actions/provider-secret-check-actions";
/**
 * Client adapter of the provider dialog: typed query keys, read functions and
 * the mutations it calls. Reads go through React Query; writes are server
 * actions with origin protection, and completion refreshes server state only
 * when a mutation changes the server-rendered dashboard.
 */
export const providerSetupQueryKeys = {
  workspace: (workspaceId: string) => ["provider-setup", workspaceId] as const,
  list: (workspaceId: string) =>
    ["provider-setup", workspaceId, "list"] as const,
  view: (workspaceId: string, repositoryIds: readonly string[]) =>
    [
      "provider-setup",
      workspaceId,
      "view",
      [...repositoryIds].sort().join(","),
    ] as const,
  secretStatus: (
    workspaceId: string,
    repositoryId: string,
    authMode: ProviderAuthMode,
  ) =>
    ["provider-setup", workspaceId, "secret", repositoryId, authMode] as const,
  managedKey: (workspaceId: string, authMode: ManagedApiKeyAuthMode) =>
    ["provider-setup", workspaceId, "managed-key", authMode] as const,
};

export async function fetchProviderSetupView(
  workspaceId: string,
  repositoryIds: readonly string[],
): Promise<ProviderSetupView> {
  const params = new URLSearchParams({ workspace: workspaceId });
  for (const repositoryId of repositoryIds)
    params.append("repository", repositoryId);
  const response = await fetch(`/api/dashboard/provider-setup?${params}`, {
    cache: "no-store",
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(
      body && typeof body === "object" && "error" in body
        ? String((body as { readonly error: unknown }).error)
        : "provider_setup_unavailable",
    );
  return body as ProviderSetupView;
}

/** What the dialog offers for its target; fetched while it is open. */
export function useProviderSetupView(input: {
  readonly workspaceId: string;
  readonly repositoryIds: readonly string[];
  readonly enabled: boolean;
}) {
  return useQuery({
    queryKey: providerSetupQueryKeys.view(
      input.workspaceId,
      input.repositoryIds,
    ),
    queryFn: () =>
      fetchProviderSetupView(input.workspaceId, input.repositoryIds),
    enabled: input.enabled,
    // Decisions depend on roles and Access rights; keep them fresh.
    staleTime: 15_000,
  });
}

export async function fetchProviderListView(
  workspaceId: string,
  signal?: AbortSignal,
): Promise<ProviderListView> {
  const params = new URLSearchParams({ workspace: workspaceId });
  const response = await fetch(`/api/dashboard/provider-list?${params}`, {
    cache: "no-store",
    ...(signal ? { signal } : {}),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(
      body && typeof body === "object" && "error" in body
        ? String((body as { readonly error: unknown }).error)
        : "provider_list_unavailable",
    );
  // A proxy page or a truncated body is a failed read, never a list: the
  // query then keeps the list it already shows.
  if (!isProviderListViewOf(body, workspaceId))
    throw new Error("provider_list_unavailable");
  return body;
}

function isProviderListViewOf(
  body: unknown,
  workspaceId: string,
): body is ProviderListView {
  if (!body || typeof body !== "object") return false;
  const view = body as Partial<Record<keyof ProviderListView, unknown>>;
  return (
    view.workspaceId === workspaceId &&
    typeof view.readAt === "number" &&
    Array.isArray(view.rows)
  );
}

/**
 * The workspace Providers list. The server render is its first paint; a
 * provider write refetches it through `useProviderSetupCompletion`, so the
 * list is current when the write's dialog closes instead of only after the
 * whole dashboard has re-rendered. Of the server render and the cached read,
 * the one read last wins.
 */
export function useProviderListView(
  serverView: ProviderListView,
): ProviderListView {
  const { workspaceId } = serverView;
  const cached = useQuery({
    queryKey: providerSetupQueryKeys.list(workspaceId),
    queryFn: ({ signal }) => fetchProviderListView(workspaceId, signal),
    initialData: serverView,
    // Server renders and provider writes keep it current; no focus polling.
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  }).data;
  return cached.readAt > serverView.readAt ? cached : serverView;
}

export type ProviderSecretStatus = Awaited<
  ReturnType<typeof checkProviderRepositorySecretClientAction>
>["status"];

/** Whether the repository's GitHub Actions secret for a provider exists. */
export function useProviderSecretStatus(input: {
  readonly workspaceId: string;
  readonly repositoryId: string;
  readonly authMode: ProviderAuthMode;
  readonly enabled: boolean;
  /** An exact readiness read on each opening, including after a reconnect. */
  readonly freshOnOpen?: boolean;
}) {
  return useQuery({
    queryKey: providerSetupQueryKeys.secretStatus(
      input.workspaceId,
      input.repositoryId,
      input.authMode,
    ),
    queryFn: async () => {
      const formData = new FormData();
      formData.set("workspaceId", input.workspaceId);
      formData.set("repositoryId", input.repositoryId);
      formData.set(
        "providerKind",
        getProviderAuthModeMetadata(input.authMode).providerKind,
      );
      formData.set("authMode", input.authMode);
      return (await checkProviderRepositorySecretClientAction(formData)).status;
    },
    enabled: input.enabled,
    // GitHub metadata changes outside ReviewRouter; recheck after a minute.
    staleTime: input.freshOnOpen ? 0 : 60_000,
    refetchOnMount: input.freshOnOpen ? "always" : true,
    retry: false,
  });
}

export type CodexSetupCommand = Readonly<{
  command: string;
  expiresAt: string;
  providerInstanceId: string;
}>;

/** Only safe codes leave this adapter; an error body may contain other data. */
export class CodexSetupCommandError extends Error {
  constructor(
    readonly code: string,
    readonly outcomeUnknown: boolean,
  ) {
    super(code);
    this.name = "CodexSetupCommandError";
  }
}

type CodexSetupTarget = Readonly<{
  workspaceId: string;
  repositoryId: string;
}>;

/** Imperative mutations: the short-lived command never enters a query cache. */
export function requestCodexSetupCommand(
  target: CodexSetupTarget,
): Promise<CodexSetupCommand> {
  return mutateCodexSetup("setup-command", target);
}

export function recoverCodexSetupCommand(
  input: CodexSetupTarget &
    Readonly<{
      recoveryRequestId: string;
      acknowledgement: "all_prior_installers_and_writers_are_stopped";
    }>,
): Promise<CodexSetupCommand> {
  return mutateCodexSetup("setup-recovery", input);
}

async function mutateCodexSetup(
  action: "setup-command" | "setup-recovery",
  input: CodexSetupTarget &
    Readonly<{ recoveryRequestId?: string; acknowledgement?: string }>,
): Promise<CodexSetupCommand> {
  const formData = new FormData();
  formData.set("workspaceId", input.workspaceId);
  formData.set("repositoryId", input.repositoryId);
  if (input.recoveryRequestId)
    formData.set("recoveryRequestId", input.recoveryRequestId);
  if (input.acknowledgement)
    formData.set("acknowledgement", input.acknowledgement);
  try {
    const response = await fetch(`/api/dashboard/codex-rotating/${action}`, {
      method: "POST",
      body: formData,
      cache: "no-store",
    });
    const body: unknown = await response.json();
    if (!response.ok) {
      const code =
        body &&
        typeof body === "object" &&
        "error" in body &&
        typeof body.error === "string" &&
        /^[a-z][a-z0-9_]{0,99}$/.test(body.error)
          ? body.error
          : "dashboard_action_failed";
      throw new CodexSetupCommandError(code, false);
    }
    if (
      !body ||
      typeof body !== "object" ||
      !("command" in body) ||
      typeof body.command !== "string" ||
      !body.command.trim() ||
      !("expiresAt" in body) ||
      typeof body.expiresAt !== "string" ||
      !Number.isFinite(Date.parse(body.expiresAt)) ||
      !("providerInstanceId" in body) ||
      typeof body.providerInstanceId !== "string" ||
      !body.providerInstanceId.trim()
    ) {
      throw new CodexSetupCommandError("codex_setup_outcome_unknown", true);
    }
    return {
      command: body.command,
      expiresAt: body.expiresAt,
      providerInstanceId: body.providerInstanceId,
    };
  } catch (error) {
    if (error instanceof CodexSetupCommandError) throw error;
    // A lost or malformed response does not prove the mutation did not happen.
    throw new CodexSetupCommandError("codex_setup_outcome_unknown", true);
  }
}

/**
 * The dialog's and the Providers list's writes: server actions, each deciding
 * again under its own locks.
 */
export {
  inheritWorkspaceDefaultProviderAction as inheritWorkspaceDefaultProvider,
  saveProviderSetupAction as saveProviderSetup,
  saveProviderRosterAction as saveProviderRoster,
} from "../actions/provider-setup-actions";
export {
  archiveProviderProfileAction as archiveProviderProfile,
  clearWorkspaceDefaultProviderAction as clearWorkspaceDefaultProvider,
  createProviderProfileAction as createProviderProfile,
  updateProviderProfileAction as updateProviderProfile,
} from "../actions/provider-profile-actions";

export type ManagedProviderKeyState = Readonly<{
  connected: boolean;
  keyVersion: number | null;
  repositories: readonly Readonly<{
    repositoryId: string;
    repositoryFullName: string;
    status: ProviderApiKeyRepositoryResult["status"];
  }>[];
}>;

export async function fetchManagedProviderKeyState(
  workspaceId: string,
  authMode: ManagedApiKeyAuthMode,
): Promise<ManagedProviderKeyState> {
  const params = new URLSearchParams({
    workspace: workspaceId,
    providerType: managedApiKeyProviderTypes[authMode],
  });
  const response = await fetch(`/api/dashboard/provider-keys?${params}`, {
    cache: "no-store",
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(
      body && typeof body === "object" && "error" in body
        ? String((body as { readonly error: unknown }).error)
        : "provider_key_request_failed",
    );
  return body as ManagedProviderKeyState;
}

/** The saved key of a managed provider and where it is installed. */
export function useManagedProviderKeyState(input: {
  readonly workspaceId: string;
  readonly authMode: ManagedApiKeyAuthMode;
  readonly enabled: boolean;
}) {
  return useQuery({
    queryKey: providerSetupQueryKeys.managedKey(
      input.workspaceId,
      input.authMode,
    ),
    queryFn: () =>
      fetchManagedProviderKeyState(input.workspaceId, input.authMode),
    enabled: input.enabled,
    // Installs run in the background of an apply; recheck while open.
    staleTime: 30_000,
    retry: false,
  });
}

/**
 * After a provider write, refetch the workspace's provider reads, including
 * the Providers list. Refresh the server-rendered dashboard only when the
 * write changes server-owned setup state; adding a non-default profile does not.
 */
export function useProviderSetupCompletion(workspaceId: string) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();
  const complete = useCallback(
    async (options: { readonly refreshDashboard?: boolean } = {}) => {
      await queryClient.invalidateQueries({
        queryKey: providerSetupQueryKeys.workspace(workspaceId),
      });
      if (options.refreshDashboard !== false) {
        startTransition(() => router.refresh());
      }
    },
    [queryClient, router, workspaceId],
  );
  return { complete, refreshing };
}

export type ProviderSecretConfirmation = Readonly<{
  params: Record<string, string>;
}>;

/** Marks a provider credential of the repository as set up. */
export async function confirmProviderSecretSetup(
  formData: FormData,
): Promise<ProviderSecretConfirmation> {
  const response = await fetch("/api/dashboard/provider-secret-setup/confirm", {
    method: "POST",
    body: formData,
  });
  if (!response.ok) throw new Error("provider_setup_confirm_failed");
  const result: unknown = await response.json();
  if (
    !result ||
    typeof result !== "object" ||
    !("params" in result) ||
    !result.params ||
    typeof result.params !== "object" ||
    !Object.values(result.params).every((value) => typeof value === "string")
  )
    throw new Error("provider_setup_confirm_invalid_response");
  return result as ProviderSecretConfirmation;
}

export type ManagedProviderKeyResult = Readonly<{
  results: readonly ProviderApiKeyRepositoryResult[];
}>;

/**
 * Saves (when `apiKey` is given) and installs the server-held key of a
 * managed provider into repository GitHub Actions secrets. Owner/admin only.
 */
export async function installManagedProviderKey(input: {
  readonly workspaceId: string;
  readonly authMode: ManagedApiKeyAuthMode;
  readonly apiKey?: string;
  readonly repositoryIds: readonly string[];
}): Promise<ManagedProviderKeyResult> {
  const response = await fetch("/api/dashboard/provider-keys/apply", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      workspaceId: input.workspaceId,
      providerType: managedApiKeyProviderTypes[input.authMode],
      ...(input.apiKey ? { apiKey: input.apiKey } : {}),
      repositoryIds: input.repositoryIds,
    }),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(
      body && typeof body === "object" && "error" in body
        ? String((body as { readonly error: unknown }).error)
        : "provider_key_apply_failed",
    );
  return body as ManagedProviderKeyResult;
}
