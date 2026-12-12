import { FormSubmitButton } from "../../../dashboard-mutations/ui";

/** Connect, reconnect and disconnect the person's own GitHub consent. */
export function GitHubConsentControls({
  revision,
  state,
  enabled,
}: {
  readonly revision: number | null;
  readonly state: string;
  readonly enabled: boolean;
}): React.ReactElement {
  return (
    <div className="space-y-4">
      <form
        action="/api/connections/github/begin"
        method="post"
        className="space-y-3"
      >
        <input type="hidden" name="revision" value={revision ?? "absent"} />
        <p className="text-sm leading-6 text-slate-300">
          Continue to GitHub to review and approve the App's access for this
          account. Cancelling leaves your existing connection unchanged.
        </p>
        <FormSubmitButton
          disabled={!enabled || state === "conflict"}
          pendingLabel="Opening GitHub…"
          idleLabel={revision === null ? "Connect GitHub" : "Reconnect GitHub"}
        />
      </form>
      {state === "connected" ? (
        <form
          action="/api/connections/github/disconnect"
          method="post"
          className="space-y-3 border-t border-cyan-200/10 pt-4"
        >
          <input type="hidden" name="revision" value={revision ?? "absent"} />
          <p className="text-sm leading-6 text-slate-300">
            Disconnect only your GitHub grant. This leaves your sign-in,
            workspaces and shared App installations in place.
          </p>
          <FormSubmitButton
            variant="outline"
            disabled={!enabled}
            pendingLabel="Disconnecting…"
            idleLabel="Disconnect GitHub"
          />
        </form>
      ) : null}
      {!enabled ? (
        <p className="text-sm text-amber-100">
          Source connection changes are unavailable in this environment.
        </p>
      ) : null}
    </div>
  );
}
