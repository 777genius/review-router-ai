import type {
  ProviderAuthMode,
  ProviderKind,
} from "@reviewrouter/features-review-providers";

export const providerSetupConfirmedEventName =
  "reviewrouter:provider-setup-confirmed";
export const setupPullRequestMergedEventName =
  "reviewrouter:setup-pull-request-merged";

export type ProviderSetupConfirmedEventDetail = {
  readonly repositoryId: string;
  readonly repositoryFullName: string;
  readonly providerKind?: ProviderKind;
  readonly authMode?: ProviderAuthMode;
};

export type SetupPullRequestMergedEventDetail = {
  readonly repositoryId: string;
};

export function providerSetupConfirmedEvent(
  detail: ProviderSetupConfirmedEventDetail,
): CustomEvent<ProviderSetupConfirmedEventDetail> {
  return new CustomEvent(providerSetupConfirmedEventName, { detail });
}

export function setupPullRequestMergedEvent(
  detail: SetupPullRequestMergedEventDetail,
): CustomEvent<SetupPullRequestMergedEventDetail> {
  return new CustomEvent(setupPullRequestMergedEventName, { detail });
}

let openProviderSetupDialogCount = 0;
let refreshed = false;
let refreshGeneration = 0;
let pendingRefreshRouter: { refresh(): void } | null = null;

/** Isolate deferred dialog-refresh state between component tests. */
export function resetProviderSetupDialogStateForTests(): void {
  openProviderSetupDialogCount = 0;
  refreshed = false;
  refreshGeneration += 1;
  pendingRefreshRouter = null;
}

/** Keep server refreshes from unmounting a provider dialog mid-setup. */
export function providerSetupDialogOpened(): void {
  openProviderSetupDialogCount += 1;
}

/** Flush one deferred setup refresh after the last provider dialog closes. */
export function providerSetupDialogClosed(): void {
  if (openProviderSetupDialogCount === 0) return;
  openProviderSetupDialogCount -= 1;
  if (
    openProviderSetupDialogCount !== 0 ||
    pendingRefreshRouter === null ||
    refreshed
  )
    return;
  const router = pendingRefreshRouter;
  pendingRefreshRouter = null;
  refreshSetupOnce(router);
}

/**
 * One server refresh for the setup events sent together (in one synchronous
 * run, until the next microtask). Every repository row listens to them, and a
 * second `router.refresh()` in that run after the repository search rewrote
 * the URL makes the Next router reload the whole document, which closes open
 * rows and dialogs. While any provider dialog is open, retain the optimistic
 * UI and defer the refresh until that dialog closes.
 */
export function refreshAfterSetupEvent(router: { refresh(): void }): void {
  if (openProviderSetupDialogCount > 0) {
    pendingRefreshRouter ??= router;
    return;
  }
  refreshSetupOnce(router);
}

function refreshSetupOnce(router: { refresh(): void }): void {
  if (refreshed) return;
  refreshed = true;
  const generation = ++refreshGeneration;
  queueMicrotask(() => {
    if (generation !== refreshGeneration) return;
    refreshed = false;
    if (openProviderSetupDialogCount === 0 && pendingRefreshRouter !== null) {
      const pending = pendingRefreshRouter;
      pendingRefreshRouter = null;
      refreshSetupOnce(pending);
    }
  });
  router.refresh();
}
