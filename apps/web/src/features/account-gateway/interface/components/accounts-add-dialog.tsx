"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Dialog, SelectField } from "@reviewrouter/ui";
import { accountsCopy } from "../../application/accounts-copy";

export function AccountsAddDialog({
  personalConnect,
  organizationConnect,
  workspaceName,
  initiallyOpen = false,
}: {
  personalConnect: ReactNode;
  organizationConnect: ReactNode;
  workspaceName: string;
  initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  useEffect(() => {
    if (!initiallyOpen) return;
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.get("dialog") === "add-account") {
        url.searchParams.delete("dialog");
        window.history.replaceState(
          window.history.state,
          "",
          `${url.pathname}${url.search}${url.hash}`,
        );
      }
    } catch {
      // Keep the dialog open even if history cannot be updated.
    }
  }, [initiallyOpen]);
  const [path, setPath] = useState<"personal" | "organization">("personal");
  const cancel = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  function clearUnsubmittedCredentials() {
    popup.current
      ?.querySelectorAll<
        HTMLInputElement | HTMLTextAreaElement
      >('input[type="password"], input[name="callbackURL"], input[name="authorizationCode"], textarea[name="credential"], input[name="credentialFile"]')
      .forEach((field) => {
        field.value = "";
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
  }
  // Closes the dialog to reveal the Connections list right under it.
  function showConnectionsList() {
    clearUnsubmittedCredentials();
    setOpen(false);
  }
  return (
    <>
      <Dialog.Root
        open={open}
        onOpenChange={(next) => {
          if (!next) clearUnsubmittedCredentials();
          setOpen(next);
        }}
      >
        <Dialog.Trigger render={<Button variant="outline" />}>
          {accountsCopy.add}
        </Dialog.Trigger>
        <Dialog.Portal keepMounted>
          <Dialog.Backdrop />
          <Dialog.Popup
            ref={popup}
            initialFocus={cancel}
            className="w-[min(92vw,36rem)]"
          >
            <Dialog.Title>{accountsCopy.add}</Dialog.Title>
            <Dialog.Description>
              Choose your provider and connect securely.
            </Dialog.Description>
            <Button
              variant="ghost"
              className="mt-3"
              onClick={showConnectionsList}
            >
              Use an existing connection
            </Button>
            <div className="my-4 max-w-sm">
              <SelectField
                name="connectionOwnership"
                label="Owner"
                value={path}
                onValueChange={(next) => {
                  clearUnsubmittedCredentials();
                  if (next === "personal" || next === "organization")
                    setPath(next);
                }}
                options={[
                  {
                    value: "personal",
                    label: "You · personal account",
                  },
                  {
                    value: "organization",
                    label: `${workspaceName} · organization account`,
                  },
                ]}
              />
            </div>
            <div hidden={path !== "organization"}>
              <p className="mb-4 text-sm text-slate-400">
                Owned by {workspaceName}. Workspace admins manage this
                connection.
              </p>
              {organizationConnect}
            </div>
            <div hidden={path !== "personal"}>{personalConnect}</div>
            <Dialog.Footer>
              <Dialog.Close render={<Button ref={cancel} variant="outline" />}>
                Close
              </Dialog.Close>
            </Dialog.Footer>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
