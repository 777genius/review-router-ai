"use server";

import { assertDashboardMutationAllowed } from "../../../workspace-access/adapters/server/dashboard-mutations";
import { readFormString } from "../../../dashboard-mutations/application/dashboard-action-form-readers";
import { safeDashboardErrorCode } from "../../../dashboard-mutations/application/dashboard-error-codes";
import { redirectAfterMutation } from "../../../dashboard-navigation/adapters/server/dashboard-mutation-navigation";

export async function createMemoryItemAction(
  formData: FormData,
): Promise<never> {
  const params = await refusePausedMemoryMutation(formData);

  redirectAfterMutation(formData, params);
}

export async function createMemoryItemClientAction(
  formData: FormData,
): Promise<{ readonly params: Record<string, string> }> {
  const params = await refusePausedMemoryMutation(formData);

  return { params };
}

export async function confirmMemorySuggestionAction(
  formData: FormData,
): Promise<never> {
  const params = await refusePausedMemoryMutation(formData);

  redirectAfterMutation(formData, params);
}

export async function confirmMemorySuggestionClientAction(
  formData: FormData,
): Promise<{ readonly params: Record<string, string> }> {
  const params = await refusePausedMemoryMutation(formData);

  return { params };
}

export async function rejectMemorySuggestionAction(
  formData: FormData,
): Promise<never> {
  const params = await refusePausedMemoryMutation(formData);

  redirectAfterMutation(formData, params);
}

export async function rejectMemorySuggestionClientAction(
  formData: FormData,
): Promise<{ readonly params: Record<string, string> }> {
  const params = await refusePausedMemoryMutation(formData);

  return { params };
}

export async function editMemoryItemAction(formData: FormData): Promise<never> {
  const params = await refusePausedMemoryMutation(formData);

  redirectAfterMutation(formData, params);
}

export async function editMemoryItemClientAction(
  formData: FormData,
): Promise<{ readonly params: Record<string, string> }> {
  const params = await refusePausedMemoryMutation(formData);

  return { params };
}

export async function disableMemoryItemAction(
  formData: FormData,
): Promise<never> {
  const params = await refusePausedMemoryMutation(formData);

  redirectAfterMutation(formData, params);
}

export async function disableMemoryItemClientAction(
  formData: FormData,
): Promise<{ readonly params: Record<string, string> }> {
  const params = await refusePausedMemoryMutation(formData);

  return { params };
}

export async function deleteMemoryItemAction(
  formData: FormData,
): Promise<never> {
  const params = await refusePausedMemoryMutation(formData);

  redirectAfterMutation(formData, params);
}

export async function deleteMemoryItemClientAction(
  formData: FormData,
): Promise<{ readonly params: Record<string, string> }> {
  const params = await refusePausedMemoryMutation(formData);

  return { params };
}

// Keep old server-action references safe while every dashboard memory control is
// paused. Only the workspace needed for authentication is read from the request.
async function refusePausedMemoryMutation(
  formData: FormData,
): Promise<Record<string, string>> {
  const workspaceId = readFormString(formData, "workspaceId");
  const params = { workspace: workspaceId, section: "memory" };
  try {
    await assertDashboardMutationAllowed(workspaceId);
    return { ...params, error: "memory_dashboard_in_development" };
  } catch (error) {
    return { ...params, error: safeDashboardErrorCode(error) };
  }
}
