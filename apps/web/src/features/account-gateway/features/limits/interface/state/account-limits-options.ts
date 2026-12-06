import {
  type QueryClient,
  queryOptions,
  mutationOptions,
} from "@tanstack/react-query";
import {
  AccountDiagnosisError,
  type AccountLimitsView,
  type AccountsResult,
} from "../../../../public";
import { readAccountLimits } from "../../adapters/outbound-http/account-limits-api";
import type {
  AccountLimitsRefresh,
  AccountLimitsRequest,
} from "../../application/account-limits-request";
import {
  accountLimitsKey,
  hasNewerObservation,
} from "../../application/account-limits-query";

export type AccountLimitsRefreshOutcome =
  | {
      readonly newer: boolean;
      readonly displayToken: string;
      readonly fetchedAt: string;
    }
  | undefined;

export function accountLimitsRefreshOptions(
  scope: string,
  request: AccountLimitsRequest,
  client: QueryClient,
  refresh: AccountLimitsRefresh,
) {
  return mutationOptions({
    mutationKey: [
      "account-limits-refresh",
      scope,
      request.connectionId,
    ] as const,
    retry: false,
    gcTime: 0,
    mutationFn: async (): Promise<AccountLimitsRefreshOutcome> => {
      const key = accountLimitsKey(scope, request.connectionId);
      const before =
        client.getQueryData<AccountsResult<AccountLimitsView>>(key);
      if (before?.status !== "ok" || !before.value.refreshAvailable)
        throw new AccountDiagnosisError({
          code: "unsupported",
          source: "application",
        });
      await client.cancelQueries({ queryKey: key, exact: true });
      const result = await refresh(request);
      const current =
        client.getQueryData<AccountsResult<AccountLimitsView>>(key);
      // A detached/reconnected account or a discarded view cannot be resurrected
      // by a late result from the previous lifetime.
      if (
        current?.status !== "ok" ||
        current.value.displayToken !== before.value.displayToken
      )
        return;
      // A real authorization loss must erase the prior numeric observation.
      if (result.status === "denied") {
        client.setQueryData(key, result);
        return;
      }
      if (result.status !== "ok")
        throw new AccountDiagnosisError(
          result.diagnosis ?? {
            code:
              result.status === "invalid" ? "invalid_request" : result.status,
            source: "application",
          },
        );
      if (result.value.status === "unavailable")
        throw new AccountDiagnosisError({
          code: "unavailable",
          source: "gateway",
        });
      if (result.value.status === "unsupported")
        throw new AccountDiagnosisError({
          code: "unsupported",
          source: "gateway",
        });
      if (result.value.fetchedAt < current.value.fetchedAt) return;
      client.setQueryData(key, result);
      return {
        newer: hasNewerObservation(before.value, result.value),
        displayToken: result.value.displayToken,
        fetchedAt: result.value.fetchedAt,
      };
    },
  });
}

export function accountLimitsOptions(
  scope: string,
  request: AccountLimitsRequest,
  client: QueryClient,
) {
  return queryOptions({
    queryKey: accountLimitsKey(scope, request.connectionId),
    queryFn: async ({ signal }) => {
      const key = accountLimitsKey(scope, request.connectionId);
      const before =
        client.getQueryData<AccountsResult<AccountLimitsView>>(key);
      const result = await readAccountLimits(request, signal);
      const current =
        client.getQueryData<AccountsResult<AccountLimitsView>>(key);
      if (
        signal.aborted ||
        (before?.status === "ok" &&
          current?.status === "ok" &&
          before.value.displayToken !== current.value.displayToken)
      )
        throw new Error("Connection changed");
      if (
        result.status === "unavailable" ||
        (result.status === "ok" &&
          result.value.status === "unavailable" &&
          before?.status === "ok" &&
          before.value.status === "snapshot" &&
          before.value.displayToken === result.value.displayToken)
      )
        throw new Error("Saved account limits unavailable");
      return result;
    },
    staleTime: 30_000,
    retry: false,
    enabled: false,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}
