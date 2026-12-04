"use client";

import type {
  AccountLifecycleApi,
  AccountLifecycleView,
} from "../../features/lifecycle/public";
import {
  mutateAccountLifecycle,
  continueAccountLifecycleOperation,
} from "../actions/account-lifecycle-actions";
import type { AccountsResult } from "../../application/account-views";

export const accountLifecycleApi: AccountLifecycleApi = {
  mutate: mutateAccountLifecycle,
  continue: continueAccountLifecycleOperation,
  async read(context, workspaceId, original) {
    try {
      const query = new URLSearchParams({
        context,
        view: "lifecycle",
        request: JSON.stringify({ workspaceId, ...original }),
      });
      const response = await fetch(`/api/dashboard/accounts/access?${query}`, {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) return { status: "unavailable" };
      const result =
        (await response.json()) as AccountsResult<AccountLifecycleView>;
      return ["ok", "denied", "conflict", "invalid", "unavailable"].includes(
        result?.status,
      )
        ? result
        : { status: "unavailable" };
    } catch {
      return { status: "unavailable" };
    }
  },
};
