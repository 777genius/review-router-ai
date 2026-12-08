"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ActionToast } from "../../../dashboard-mutations/ui";
import {
  type ReviewConfigActionParams,
  type ReviewConfigActionResult,
  type ReviewConfigActionToast,
  reviewConfigActionToast,
} from "../../application/review-config-action-toast";

export function useReviewConfigActionToast(): {
  readonly toast: React.ReactElement | null;
  readonly run: (
    action: () => Promise<ReviewConfigActionResult>,
    fallbackParams: ReviewConfigActionParams,
  ) => Promise<boolean>;
} {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [toast, setToast] = useState<ReviewConfigActionToast | null>(null);

  return {
    toast: toast ? (
      <ActionToast
        key={toast.key}
        tone={toast.tone}
        title={toast.title}
        body={toast.body}
      />
    ) : null,
    run: async (action, fallbackParams) => {
      let params: ReviewConfigActionParams;
      try {
        ({ params } = await action());
      } catch {
        params = fallbackParams;
      }

      replaceDashboardContextUrl(params);
      setToast((current) => ({
        ...reviewConfigActionToast(params),
        key: (current?.key ?? 0) + 1,
      }));
      if (!params.error) startTransition(() => router.refresh());
      return !params.error;
    },
  };
}

function replaceDashboardContextUrl(params: ReviewConfigActionParams): void {
  const url = new URL(window.location.href);
  let changed = false;

  for (const key of [
    "notice",
    "error",
    "pr",
    "setupOutcome",
    "recoveryError",
    "workflowPath",
    "version",
  ]) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key);
      changed = true;
    }
  }

  for (const key of ["workspace", "section"] as const) {
    const value = params[key];
    if (value && url.searchParams.get(key) !== value) {
      url.searchParams.set(key, value);
      changed = true;
    }
  }

  if (!changed) return;

  const search = url.searchParams.toString();
  window.history.replaceState(
    window.history.state,
    "",
    `${url.pathname}${search ? `?${search}` : ""}${url.hash}`,
  );
}
