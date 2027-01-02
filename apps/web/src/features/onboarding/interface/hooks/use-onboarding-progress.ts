"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createOnboardingTestPullRequest,
  fetchOnboardingStatus,
} from "../../adapters/outbound-http/onboarding-api";
import type { OnboardingTrackedTestPullRequest } from "../../adapters/outbound-http/onboarding-api";

const POINTER_PREFIX = "reviewrouter:onboarding:test-pr:";
const DISMISSED_PREFIX = "reviewrouter:onboarding:dismissed:";

function pointerKey(workspaceId: string): string {
  return `${POINTER_PREFIX}${workspaceId}`;
}

function dismissedKey(workspaceId: string): string {
  return `${DISMISSED_PREFIX}${workspaceId}`;
}

function readPointer(
  workspaceId: string,
): OnboardingTrackedTestPullRequest | null {
  try {
    const raw = window.localStorage.getItem(pointerKey(workspaceId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      "number" in parsed &&
      typeof parsed.number === "number" &&
      Number.isSafeInteger(parsed.number) &&
      parsed.number > 0 &&
      "repositoryId" in parsed &&
      typeof parsed.repositoryId === "string"
    )
      return { repositoryId: parsed.repositoryId, number: parsed.number };
    return null;
  } catch {
    return null;
  }
}

export function useOnboardingTestPullRequest(workspaceId: string) {
  const [pointer, setPointerState] =
    useState<OnboardingTrackedTestPullRequest | null>(null);
  useEffect(() => {
    setPointerState(readPointer(workspaceId));
  }, [workspaceId]);
  const setPointer = useCallback(
    (next: OnboardingTrackedTestPullRequest | null) => {
      setPointerState(next);
      try {
        if (next)
          window.localStorage.setItem(
            pointerKey(workspaceId),
            JSON.stringify(next),
          );
        else window.localStorage.removeItem(pointerKey(workspaceId));
      } catch {
        // Storage can be unavailable; the current view still works.
      }
    },
    [workspaceId],
  );
  return [pointer, setPointer] as const;
}

export function useOnboardingDismissed(workspaceId: string) {
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    try {
      setDismissed(window.localStorage.getItem(dismissedKey(workspaceId)) === "true");
    } catch {
      setDismissed(false);
    }
  }, [workspaceId]);
  const dismiss = useCallback(() => {
    setDismissed(true);
    try {
      window.localStorage.setItem(dismissedKey(workspaceId), "true");
    } catch {
      // Dismissal stays for this view only.
    }
  }, [workspaceId]);
  return [dismissed, dismiss] as const;
}

export function useOnboardingStatus(
  workspaceId: string,
  options: Readonly<{ enabled?: boolean; preview?: boolean }> = {},
) {
  const queryClient = useQueryClient();
  const [pointer, setPointer] = useOnboardingTestPullRequest(workspaceId);
  const queryKey = useMemo(
    () => [
      "dashboard-onboarding",
      workspaceId,
      pointer?.repositoryId ?? null,
      pointer?.number ?? null,
      options.preview === true,
    ],
    [workspaceId, pointer?.repositoryId, pointer?.number, options.preview],
  );
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      fetchOnboardingStatus({
        workspaceId,
        testPullRequest: pointer,
        preview: options.preview === true,
        signal,
      }),
    enabled: options.enabled !== false,
    staleTime: 2_000,
    refetchInterval: (state) => {
      const data = state.state.data;
      if (data?.hidden) return false;
      if (
        data &&
        data.progress.completed === data.progress.total &&
        data.progress.total > 0
      )
        return false;
      return data ? 5_000 : 2_000;
    },
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: 1,
  });
  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: ["dashboard-onboarding", workspaceId],
    });
  }, [queryClient, workspaceId]);
  const createTestPullRequest = useCallback(
    async (input: {
      repositoryId: string;
      idempotencyKey: string;
    }) => {
      const result = await createOnboardingTestPullRequest({
        workspaceId,
        preview: options.preview === true,
        ...input,
      });
      if (result.ok) {
        setPointer({
          repositoryId: result.repositoryId,
          number: result.number,
        });
        await queryClient.invalidateQueries({
          queryKey: ["dashboard-onboarding", workspaceId],
        });
      }
      return result;
    },
    [options.preview, queryClient, setPointer, workspaceId],
  );
  return {
    query,
    refresh,
    createTestPullRequest,
    pointer,
    setPointer,
  };
}
