"use client";

import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Button, Checkbox, Dialog } from "@reviewrouter/ui";
import type { PersonalAccountsApi } from "../../application/personal-accounts";
import { errorText } from "../../application/personal-account-receipt";
import { keys } from "../state/personal-account-state";

export function ShareDialog({
  scope,
  api,
  sourceIds,
  disabled,
  share,
}: {
  scope: string;
  api: PersonalAccountsApi;
  sourceIds: readonly string[];
  disabled: boolean;
  share(
    targets: readonly {
      workspaceId: string;
      predecessors?: readonly {
        sourceId: string;
        bindingId: string;
        revision: number;
      }[];
    }[],
  ): Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const organizations = useInfiniteQuery({
    queryKey: keys.organizations(scope, sourceIds),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.listEligibleOrganizations({
        sourceIds,
        ...(pageParam ? { afterWorkspaceId: pageParam } : {}),
        limit: 25,
      }),
    getNextPageParam: (page) =>
      page.status === "ok" ? page.value.nextCursor : null,
    enabled: open && sourceIds.length > 0,
    staleTime: 15000,
    retry: false,
  });
  const rows =
    organizations.data?.pages.flatMap((page) =>
      page.status === "ok" ? page.value.organizations : [],
    ) ?? [];
  const failure = organizations.data?.pages.find(
    (page) => page.status !== "ok",
  );
  const targets = rows.filter((row) => selected.includes(row.workspaceId));
  const count = sourceIds.length * targets.length;
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(value) => {
        if (!submitting) {
          setOpen(value);
          setSelected([]);
        }
      }}
    >
      <Dialog.Trigger
        render={<Button variant="outline" size="sm" disabled={disabled} />}
      >
        Share selected accounts
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop />
        <Dialog.Popup>
          <Dialog.Title>Share with organizations</Dialog.Title>
          <Dialog.Description>
            Select organizations where you are an owner or admin. Your account
            name will be visible there. Each account and organization is
            processed separately; check each result below.
          </Dialog.Description>
          <div className="my-4 max-h-72 space-y-3 overflow-y-auto">
            {organizations.isPending ? (
              <p role="status">Loading eligible organizations...</p>
            ) : null}
            {failure || organizations.isError ? (
              <p role="status">{errorText(failure?.status ?? "unavailable")}</p>
            ) : null}
            {!organizations.isPending && !failure && !rows.length ? (
              <p>
                No eligible organizations. You must be an owner or admin to
                share your account.
              </p>
            ) : null}
            {rows.map((row) => (
              <label key={row.workspaceId} className="flex items-center gap-3">
                <Checkbox
                  checked={selected.includes(row.workspaceId)}
                  disabled={submitting}
                  onChange={(event) =>
                    setSelected((prior) =>
                      event.target.checked
                        ? [...prior, row.workspaceId]
                        : prior.filter((id) => id !== row.workspaceId),
                    )
                  }
                />
                {row.label}
              </label>
            ))}
            {organizations.hasNextPage ? (
              <Button
                variant="outline"
                size="sm"
                disabled={organizations.isFetchingNextPage || submitting}
                onClick={() => void organizations.fetchNextPage()}
              >
                Load more organizations
              </Button>
            ) : null}
          </div>
          {count > 100 ? (
            <p role="alert">
              Choose at most 100 account and organization pairs per request.
            </p>
          ) : null}
          <Dialog.Footer>
            <Dialog.Close
              render={<Button variant="ghost" disabled={submitting} />}
            >
              Cancel
            </Dialog.Close>
            <Button
              disabled={
                !count ||
                count > 100 ||
                disabled ||
                submitting ||
                Boolean(failure) ||
                organizations.isError ||
                organizations.isFetching
              }
              onClick={async () => {
                setSubmitting(true);
                try {
                  await share(targets);
                  setOpen(false);
                  setSelected([]);
                } finally {
                  setSubmitting(false);
                }
              }}
            >
              Share {count || "selected"}{" "}
              {count === 1 ? "connection" : "connections"}
            </Button>
          </Dialog.Footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
