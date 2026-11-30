import { Card, LinkButton } from "@reviewrouter/ui";
import type {
  GitLabConnectionPurpose,
  GitLabResumeContext,
} from "@reviewrouter/features-auth/gitlab-connection";
import type { GitLabConnectionView } from "../../../src/server/gitlab-connection-view";
import { FormSubmitButton } from "../../form-submit-button";

export function GitLabConsentStartForm(props: {
  readonly purpose: GitLabConnectionPurpose;
  readonly revision: number | null;
  readonly resume: GitLabResumeContext;
  readonly disabled?: boolean | undefined;
}) {
  return (
    <form
      action="/api/connections/gitlab/begin"
      method="post"
      className="space-y-3"
    >
      <input type="hidden" name="purpose" value={props.purpose} />
      <input type="hidden" name="revision" value={props.revision ?? "absent"} />
      <input
        type="hidden"
        name="workspaceId"
        value={props.resume.workspaceId ?? ""}
      />
      <input
        type="hidden"
        name="sourceUrl"
        value={props.resume.sourceUrl ?? ""}
      />
      <input
        type="hidden"
        name="projects"
        value={JSON.stringify(props.resume.projectIds)}
      />
      <p className="text-sm leading-6 text-slate-300">
        {props.purpose === "inventory"
          ? "Approve read-only access to list repositories on this GitLab instance. ReviewRouter keeps this credential encrypted on the server."
          : "GitLab requires API write access to install CI variables and configuration. This approval is limited to one setup attempt for these selections and expires within ten minutes. It is never used as the review token."}
      </p>
      <FormSubmitButton
        disabled={props.disabled}
        pendingLabel="Opening GitLab…"
        idleLabel={
          props.purpose === "inventory"
            ? "Connect GitLab"
            : "Authorize installation changes"
        }
      />
    </form>
  );
}

export function GitLabConsentPanel({
  view,
  result,
}: {
  readonly view: GitLabConnectionView;
  readonly result?: string | undefined;
}) {
  const pending = view.confirmation;
  return (
    <Card className="space-y-4">
      <h2 className="text-xl font-semibold text-cyan-50">GitLab access</h2>
      {!view.configured ? (
        <p className="text-sm leading-6 text-slate-300">
          GitLab authorization is not configured here. Ask an administrator to
          register the product OAuth application for your GitLab instance. You
          can keep using your existing sign-in and workspaces.
        </p>
      ) : view.unavailable ? (
        <p role="status" className="text-sm leading-6 text-slate-300">
          GitLab connection details are temporarily unavailable. Your existing
          connection has not been replaced. Try this page again.
        </p>
      ) : (
        <>
          <p className="break-words text-sm leading-6 text-slate-300">
            {view.inventory?.state === "connected"
              ? "Read-only connection active" +
                (view.inventory.login ? " as " + view.inventory.login : "") +
                "."
              : view.inventory?.state === "busy"
                ? "A connection update is in progress. Try again shortly."
                : view.inventory?.state === "reconnect-required"
                  ? "Reconnect GitLab to renew repository access."
                  : "GitLab is not connected."}{" "}
            {view.providerInstance}
          </p>
          {result === "declined" ? (
            <p role="status" className="text-sm text-slate-300">
              GitLab authorization was cancelled. Your existing connection and
              sign-in are unchanged.
            </p>
          ) : null}
          {result === "disconnected" ? (
            <p role="status" className="text-sm text-slate-300">
              Your GitLab grant is disconnected. Sign-in, workspaces and
              installed repositories are unchanged.
            </p>
          ) : null}
          {result === "setup-abandoned" ? (
            <p role="status" className="text-sm text-slate-300">
              Installation access was discarded. Your read-only connection is
              unchanged.
            </p>
          ) : null}
          {[
            "expired",
            "reconnect",
            "permissions",
            "unavailable",
            "busy",
          ].includes(result ?? "") ? (
            <p role="status" className="text-sm text-amber-100">
              This authorization could not be used. Review the connection below,
              then start a fresh authorization or ask the GitLab project owner
              for access.
            </p>
          ) : null}
          {result === "conflict" ? (
            <p role="status" className="text-sm text-amber-100">
              This GitLab identity has an existing owner or needs instance
              verification. Sign in to that ReviewRouter account or contact
              support. No accounts or workspaces were merged.
            </p>
          ) : null}
          {pending !== null && view.consent !== null ? (
            <section
              className="space-y-3 border-t border-cyan-200/10 pt-4"
              aria-label="Confirm GitLab account"
            >
              <h3 className="text-lg font-semibold text-cyan-50">
                Confirm this GitLab account
              </h3>
              <p className="break-words text-sm leading-6 text-slate-300">
                Use <strong>{pending.login}</strong> at {view.providerInstance}{" "}
                for{" "}
                {pending.purpose === "inventory"
                  ? "read-only repository access"
                  : "one installation attempt on the selected projects"}
                ? This does not change your sign-in identity or transfer any
                existing account.
              </p>
              <div className="flex flex-wrap gap-3">
                <form action="/api/connections/gitlab/confirm" method="post">
                  <input type="hidden" name="state" value={view.consent} />
                  <FormSubmitButton
                    pendingLabel="Saving consent…"
                    idleLabel={
                      pending.purpose === "inventory"
                        ? "Use this GitLab account"
                        : "Allow these installation changes"
                    }
                  />
                </form>
                <form action="/api/connections/gitlab/cancel" method="post">
                  <input type="hidden" name="state" value={view.consent} />
                  <FormSubmitButton
                    variant="outline"
                    pendingLabel="Cancelling…"
                    idleLabel="Cancel GitLab authorization"
                  />
                </form>
              </div>
            </section>
          ) : null}
          {view.setup?.state === "connected" ? (
            <form
              action="/api/connections/gitlab/abandon"
              method="post"
              className="space-y-2"
            >
              <input
                type="hidden"
                name="revision"
                value={view.setup.revision ?? "absent"}
              />
              <p className="text-sm text-slate-300">
                Installation access is ready for its original project selection
                and this sign-in.
              </p>
              <FormSubmitButton
                variant="outline"
                pendingLabel="Discarding…"
                idleLabel="Discard installation access"
              />
            </form>
          ) : null}
          <LinkButton href="/connections" variant="outline">
            All source connections
          </LinkButton>
        </>
      )}
    </Card>
  );
}
