"use client";

import { useRef, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Button, Dialog } from "@reviewrouter/ui";
import * as Tooltip from "@radix-ui/react-tooltip";
import { FolderPlus, Users } from "lucide-react";
import { GitHubAccountAvatar } from "../../../site-chrome/ui";
import { ChooseForReviewsLink } from "../../features/lifecycle/ui";
import { accountsCopy } from "../../application/accounts-copy";
import type {
  OwnAccountGrant,
  PersonalAccountsApi,
  PersonalAccessSummary,
  PersonalSource,
} from "../../application/personal-accounts";
import { keys } from "../state/personal-account-state";

function AccessWorkspaceIdentity({
  label,
  avatarUrl,
  current = false,
  kind = "Workspace",
  slug,
}: {
  label: string;
  avatarUrl?: string | null | undefined;
  current?: boolean;
  kind?: string;
  slug?: string | null | undefined;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      {avatarUrl ? (
        <GitHubAccountAvatar avatarUrl={avatarUrl} login={label} altText="" />
      ) : (
        <span
          aria-hidden="true"
          className="grid size-7 shrink-0 place-items-center rounded-xl bg-white/[0.06] text-sm text-slate-300"
        >
          {label.slice(0, 1).toUpperCase()}
        </span>
      )}
      <div className="min-w-0">
        <p className="break-words">{label}</p>
        <p className="text-xs text-slate-400">
          {kind}
          {slug ? ` · ${slug}` : ""}
          {current ? " · current workspace" : ""}
        </p>
      </div>
    </div>
  );
}

export function WorkspaceAccess({
  scope,
  summary,
  source,
  api,
  disabled,
  pendingWorkspaces,
  canAdd,
  share,
  revoke,
  currentWorkspace,
  addToWorkspace,
  message,
}: {
  scope: string;
  source: PersonalSource;
  api: PersonalAccountsApi;
  disabled: boolean;
  pendingWorkspaces: readonly string[];
  canAdd: boolean;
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
  revoke(source: PersonalSource, grant: OwnAccountGrant): Promise<void>;
  currentWorkspace: string;
  addToWorkspace: boolean;
  message: string | undefined;
  summary: PersonalAccessSummary | undefined;
}) {
  const [open, setOpen] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const grants = useInfiniteQuery({
    queryKey: keys.grants(scope, source.sourceId),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.listOwnGrants({
        sourceId: source.sourceId,
        ...(pageParam ? { afterBindingId: pageParam } : {}),
        limit: 25,
      }),
    getNextPageParam: (page) =>
      page.status === "ok" ? page.value.nextCursor : null,
    enabled: open,
    staleTime: 15000,
    retry: false,
  });
  const organizations = useInfiniteQuery({
    queryKey: keys.organizations(scope, [source.sourceId]),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.listEligibleOrganizations({
        sourceIds: [source.sourceId],
        ...(pageParam ? { afterWorkspaceId: pageParam } : {}),
        limit: 25,
      }),
    getNextPageParam: (page) =>
      page.status === "ok" ? page.value.nextCursor : null,
    enabled: open,
    staleTime: 15000,
    retry: false,
  });
  const rows = [
    ...new Map(
      (
        grants.data?.pages.flatMap((page) =>
          page.status === "ok" ? page.value.grants : [],
        ) ?? []
      ).map((grant) => [grant.bindingId, grant]),
    ).values(),
  ];
  const targets = [
    ...new Map(
      (
        organizations.data?.pages.flatMap((page) =>
          page.status === "ok" ? page.value.organizations : [],
        ) ?? []
      ).map((target) => [target.workspaceId, target]),
    ).values(),
  ];
  const grantFailure =
    grants.isError || grants.data?.pages.some((page) => page.status !== "ok");
  const targetFailure =
    organizations.isError ||
    organizations.data?.pages.some((page) => page.status !== "ok");
  // Existing grant labels are independently authorized. Never fill a hidden
  // grant name from eligible-organization cache, including former memberships.
  const newTargets = targets.filter(
    (target) =>
      target.workspaceId !== summary?.personalWorkspaceId &&
      !rows.some(
        (grant) =>
          grant.targetWorkspaceId === target.workspaceId &&
          (grant.organizationLabel === null ||
            grant.state === "active" ||
            grant.remoteFenceDelivery === "remote_pending"),
      ),
  );
  const accessLabel = addToWorkspace
    ? accountsCopy.addHere
    : accountsCopy.access;
  const accessTrigger = (
    <Dialog.Trigger
      render={
        <Button
          variant="ghost"
          size="sm"
          disabled={disabled}
          className="size-10 min-h-10 rounded-lg p-0"
        />
      }
      aria-label={`${accessLabel}: ${source.label}`}
    >
      {addToWorkspace ? (
        <FolderPlus aria-hidden="true" className="size-4" />
      ) : (
        <Users aria-hidden="true" className="size-4" />
      )}
    </Dialog.Trigger>
  );
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (value) {
          if (grants.data) void grants.refetch();
          if (organizations.data) void organizations.refetch();
        }
      }}
    >
      <Tooltip.Provider delayDuration={180}>
        <Tooltip.Root>
          <Tooltip.Trigger asChild>
            <span
              className="inline-flex"
              tabIndex={disabled ? 0 : undefined}
              aria-label={
                disabled ? `${accessLabel}: temporarily unavailable` : undefined
              }
            >
              {accessTrigger}
            </span>
          </Tooltip.Trigger>
          <Tooltip.Portal>
            <Tooltip.Content
              sideOffset={8}
              className="z-[80] rounded-lg border border-cyan-200/20 bg-[var(--rr-surface-menu)] px-3 py-2 text-xs text-slate-200 shadow-lg"
            >
              {disabled
                ? `${accessLabel}: temporarily unavailable`
                : accessLabel}
            </Tooltip.Content>
          </Tooltip.Portal>
        </Tooltip.Root>
      </Tooltip.Provider>
      <Dialog.Portal>
        <Dialog.Backdrop />
        <Dialog.Popup initialFocus={closeRef} className="w-[min(92vw,44rem)]">
          <Dialog.Title>
            {accountsCopy.access} · {source.label}
          </Dialog.Title>
          <Dialog.Description>
            Choose the workspaces where this connection can be used for reviews.
            You keep ownership and control of the connection.
          </Dialog.Description>
          {message ? (
            <p role="status" className="mt-3 text-sm text-cyan-100">
              {message}
            </p>
          ) : null}
          <div className="mt-4 space-y-3">
            <h4 className="font-medium">Workspace access</h4>
            {grants.isPending ? <p role="status">Loading access...</p> : null}
            {grantFailure ? (
              <p role="status">
                Access could not be refreshed. Existing results may be
                incomplete.
              </p>
            ) : null}
            {!grants.isPending && !grantFailure && !rows.length ? (
              <p className="text-sm text-slate-400">
                No shared workspace access on the loaded pages.
              </p>
            ) : null}
            {[...(grantFailure ? [] : rows)]
              .filter(
                (grant) =>
                  grant.state !== "revoked" ||
                  grant.remoteFenceDelivery === "remote_pending",
              )
              .sort(
                (a, b) =>
                  Number(
                    Boolean(b.organizationLabel) &&
                      b.targetWorkspaceId === currentWorkspace,
                  ) -
                  Number(
                    Boolean(a.organizationLabel) &&
                      a.targetWorkspaceId === currentWorkspace,
                  ),
              )
              .map((grant) => (
                <div
                  key={grant.bindingId}
                  className="flex flex-wrap items-center justify-between gap-3 border-b border-cyan-200/10 py-3"
                >
                  <div className="min-w-0">
                    <AccessWorkspaceIdentity
                      label={grant.organizationLabel ?? "Workspace unavailable"}
                      avatarUrl={
                        grant.organizationLabel ? grant.avatarUrl : null
                      }
                      slug={grant.organizationLabel ? grant.slug : null}
                      current={
                        Boolean(grant.organizationLabel) &&
                        grant.targetWorkspaceId === currentWorkspace
                      }
                    />
                    <p className="mt-1 text-sm text-slate-400">
                      {grant.remoteFenceDelivery === "remote_pending"
                        ? grant.state === "revoked"
                          ? "Access revoked locally; Gateway confirmation is pending"
                          : "Gateway confirmation is pending; availability is not confirmed"
                        : grant.state === "active"
                          ? "Access kept in this workspace"
                          : "Previous access revoked"}
                    </p>
                    {grant.state === "active" &&
                    grant.remoteFenceDelivery !== "remote_pending" &&
                    grant.organizationLabel ? (
                      <ChooseForReviewsLink
                        workspaceId={grant.targetWorkspaceId}
                      />
                    ) : null}
                  </div>
                  {grant.canRevoke ? (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={
                        disabled ||
                        pendingWorkspaces.includes(grant.targetWorkspaceId) ||
                        grants.isFetching ||
                        Boolean(grantFailure)
                      }
                      onClick={() => void revoke(source, grant)}
                    >
                      Remove access
                    </Button>
                  ) : null}
                </div>
              ))}
            {grants.hasNextPage ? (
              <Button
                variant="outline"
                size="sm"
                disabled={grants.isFetching}
                onClick={() => void grants.fetchNextPage()}
              >
                Load more access
              </Button>
            ) : null}
            <details className="border-t border-cyan-200/10 pt-3">
              <summary className="cursor-pointer text-sm text-slate-300">
                Revoked access history
              </summary>
              <p className="mt-2 text-xs text-slate-400">
                If the organization name is unavailable, the entry shows as
                &quot;Workspace unavailable&quot;. The source owner can revoke
                it.
              </p>
              <div className="mt-2">
                {(grantFailure ? [] : rows)
                  .filter(
                    (grant) =>
                      grant.state === "revoked" &&
                      grant.remoteFenceDelivery !== "remote_pending",
                  )
                  .map((grant) => (
                    <div
                      key={grant.bindingId}
                      className="flex flex-wrap items-center justify-between gap-2 border-b border-cyan-200/10 py-2 text-sm"
                    >
                      <div>
                        <AccessWorkspaceIdentity
                          label={
                            grant.organizationLabel ?? "Workspace unavailable"
                          }
                          avatarUrl={
                            grant.organizationLabel ? grant.avatarUrl : null
                          }
                          slug={grant.organizationLabel ? grant.slug : null}
                        />
                        <span className="block text-xs text-slate-400">
                          Previous access revoked
                        </span>
                      </div>
                      {grant.canRevoke ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={disabled || grants.isFetching}
                          onClick={() => void revoke(source, grant)}
                        >
                          Revoke exact entry
                        </Button>
                      ) : null}
                    </div>
                  ))}
              </div>
            </details>
            <h4 className="pt-2 font-medium">Add workspace</h4>
            {organizations.isPending ? (
              <p role="status">Loading eligible organizations...</p>
            ) : null}
            {targetFailure ? (
              <p role="status">Eligible workspaces could not be refreshed.</p>
            ) : null}
            {!organizations.isPending &&
            !targetFailure &&
            !newTargets.length ? (
              <p className="text-sm text-slate-400">
                No other eligible workspaces.
              </p>
            ) : null}
            {[...(targetFailure ? [] : newTargets)]
              .sort(
                (a, b) =>
                  Number(b.workspaceId === currentWorkspace) -
                  Number(a.workspaceId === currentWorkspace),
              )
              .map((target) => (
                <div
                  key={target.workspaceId}
                  className="flex flex-wrap items-center justify-between gap-3 py-2"
                >
                  <AccessWorkspaceIdentity
                    label={target.label}
                    avatarUrl={target.avatarUrl}
                    slug={target.slug}
                    current={target.workspaceId === currentWorkspace}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={`Add access to ${target.label}`}
                    disabled={
                      disabled ||
                      pendingWorkspaces.includes(target.workspaceId) ||
                      !canAdd ||
                      organizations.isFetching ||
                      grants.isPending ||
                      grants.isFetching ||
                      Boolean(grantFailure) ||
                      Boolean(targetFailure) ||
                      grants.hasNextPage
                    }
                    onClick={() => void share([target])}
                  >
                    Add
                  </Button>
                </div>
              ))}
            {organizations.hasNextPage ? (
              <Button
                variant="outline"
                size="sm"
                disabled={organizations.isFetching}
                onClick={() => void organizations.fetchNextPage()}
              >
                Load more organizations
              </Button>
            ) : null}
            {!canAdd ? (
              <p className="text-sm text-slate-400">
                This connection cannot be shared right now. Existing allowed
                access can still be revoked.
              </p>
            ) : null}
            {grants.hasNextPage ? (
              <p className="text-xs text-slate-400">
                Load all access pages before adding a workspace.
              </p>
            ) : null}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Dialog.Close render={<Button ref={closeRef} variant="outline" />}>
              Close
            </Dialog.Close>
            <Button
              variant="ghost"
              size="sm"
              disabled={grants.isFetching || organizations.isFetching}
              onClick={() =>
                void Promise.all([grants.refetch(), organizations.refetch()])
              }
            >
              Refresh access
            </Button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
