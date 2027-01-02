"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createOnboardingTestPullRequest,
  fetchOnboardingStatus,
} from "../../adapters/outbound-http/onboarding-api";
import type { OnboardingTestPullRequestRecord } from "../../application/onboarding-view-model";

const TEST_PULL_REQUEST_KEY_PREFIX = "reviewrouter:onboarding:test-pr:";
const DISMISSED_KEY_PREFIX = "reviewrouter:onboarding:dismissed:";

function readStoredTestPullRequest(
  workspaceId: string,
): OnboardingTestPullRequestRecord | null {
  try {
    const raw = window.localStorage.getItem(
      `${TEST_PULL_REQUEST_KEY_PREFIX}${workspaceId}`,
    );
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      "number" in parsed &&
      typeof parsed.number === "number" &&
      "url" in parsed &&
      typeof parsed.url === "string" &&
      "repositoryId" in parsed &&
      typeof parsed.repositoryId === "string" &&
      "repositoryFullName" in parsed &&
      typeof parsed.repositoryFullName === "string" &&
      "provider" in parsed &&
      (parsed.provider === "github" || parsed.provider === "gitlab")
    )
      return parsed as OnboardingTestPullRequestRecord;
    return null;
  } catch {
    return null;
  }
}

export function useOnboardingTestPullRequest(workspaceId: string) {
  const [record, setRecord] = useState<OnboardingTestPullRequestRecord | null>(
    null,
  );
  useEffect(() => {
    setRecord(readStoredTestPullRequest(workspaceId));
  }, [workspaceId]);
  const update = useCallback(
    (next: OnboardingTestPullRequestRecord | null) => {
      setRecord(next);
      try {
        if (next)
          window.localStorage.setItem(
            `${TEST_PULL_REQUEST_KEY_PREFIX}${workspaceId}`,
            JSON.stringify(next),
          );
        else
          window.localStorage.removeItem(
            `${TEST_PULL_REQUEST_KEY_PREFIX}${workspaceId}`,
          );
      } catch {
        // Storage can be blocked; the onboarding still works for this view.
      }
    },
    [workspaceId],
  );
  return [record, update] as const;
}

export function useOnboardingDismissed() {
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    try {
      setDismissed(
        window.localStorage.getItem(DISMISSED_KEY_PREFIX) === "true",
      );
    } catch {
      setDismissed(false);
    }
  }, []);
  const dismiss = useCallback(() => {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISSED_KEY_PREFIX, "true");
    } catch {
      // Dismissal stays for this view only.
    }
  }, []);
  return [dismissed, dismiss] as const;
}

export function useOnboardingStatus(workspaceId: string) {
  const queryClient = useQueryClient();
  const [testPullRequest, setTestPullRequest] =
    useOnboardingTestPullRequest(workspaceId);
  const queryKey = useMemo(
    () => [
      "dashboard-onboarding",
      workspaceId,
      testPullRequest?.repositoryId ?? null,
      testPullRequest?.number ?? null,
    ],
    [workspaceId, testPullRequest?.repositoryId, testPullRequest?.number],
  );
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      fetchOnboardingStatus({ workspaceId, testPullRequest, signal }),
    staleTime: 2_000,
    refetchInterval: (state) => {
      const data = state.state.data;
      if (data && data.completed === data.total) return false;
      return 4_000;
    },
    refetchOnWindowFocus: true,
    retry: 1,
  });
  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey });
  }, [queryClient, queryKey]);
  const createTestPullRequest = useCallback(
    async (repositoryId: string | null) => {
      const result = await createOnboardingTestPullRequest({
        workspaceId,
        repositoryId,
      });
      if (result.ok) {
        queryClient.setQueryData(queryKey, (previous: unknown) => previous);
        void queryClient.invalidateQueries({
          queryKey: ["dashboard-onboarding", workspaceId],
        });
      }
      return result;
    },
    [queryClient, queryKey, workspaceId],
  );
  return {
    query,
    refresh,
    createTestPullRequest,
    testPullRequest,
    setTestPullRequest,
  };
}
