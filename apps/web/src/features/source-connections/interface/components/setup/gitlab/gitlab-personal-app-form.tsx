"use client";

import { useState, type FormEvent } from "react";
import { Button, TextField } from "@reviewrouter/ui";

/** The temporary PAT is never put into React state or retained after submit. */
export function GitLabPersonalAppForm({
  baseUrl,
  allowCreate = true,
}: {
  readonly baseUrl: string;
  readonly allowCreate?: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const button = (event.nativeEvent as SubmitEvent).submitter;
    const data = new FormData(form);
    data.set(
      "registration",
      !allowCreate
        ? "reconcile"
        : button instanceof HTMLButtonElement
          ? button.value
          : "create",
    );
    const body = new URLSearchParams();
    for (const [key, value] of data)
      if (typeof value === "string") body.append(key, value);
    form.reset();
    setPending(true);
    setFailed(false);
    try {
      const response = await fetch("/api/connections/gitlab/instances", {
        method: "POST",
        body,
        cache: "no-store",
        credentials: "same-origin",
      });
      if (!response.ok) throw new Error("registration_request_refused");
      window.location.assign(response.url);
    } catch {
      setFailed(true);
      setPending(false);
    }
  }
  return (
    <form
      method="post"
      action="/api/connections/gitlab/instances"
      onSubmit={submit}
      className="space-y-3"
      autoComplete="off"
    >
      <input type="hidden" name="url" value={baseUrl} />
      <TextField
        label="Temporary personal access token"
        name="token"
        type="password"
        required
        maxLength={256}
        autoComplete="off"
      />
      {!allowCreate ? (
        <TextField
          label="Recovery Application ID (optional)"
          name="recoveryClientId"
          maxLength={256}
          autoComplete="off"
          spellCheck={false}
          hint="If the original application was removed, enter an existing personal application ID with the redirect URI below. Check registration, then save its secret below."
        />
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          name="registration"
          value="create"
          disabled={pending || !allowCreate}
        >
          Create application
        </Button>
        <Button
          type="submit"
          name="registration"
          value="reconcile"
          variant="outline"
          disabled={pending}
        >
          Check previous registration
        </Button>
      </div>
      {failed ? (
        <p role="status">
          The request could not be confirmed. Check previous registration before
          trying to create an application again.
        </p>
      ) : null}
    </form>
  );
}
