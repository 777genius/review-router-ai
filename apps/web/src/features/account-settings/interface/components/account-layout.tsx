import type { ReactNode } from "react";
import { LinkButton } from "@reviewrouter/ui";
import { getDashboardSignedInActor } from "../../../workspace-access/server";
import { webAuth } from "../../../auth/server";
import { accountSections } from "../../application/account-sections";
import { AccountShell } from "./account-shell";

export async function AccountLayout({
  children,
}: {
  readonly children: ReactNode;
}): Promise<React.ReactElement> {
  const actor = await getDashboardSignedInActor({ readOnly: true });
  if (actor === null) {
    return (
      <main className="mx-auto grid w-full max-w-3xl gap-4 px-4 py-10 sm:px-6">
        <h1 className="text-3xl font-semibold tracking-tight text-cyan-50">
          Account
        </h1>
        <p className="text-sm leading-6 text-slate-300">
          Sign in to manage your account.
        </p>
        <div>
          <LinkButton href="/auth/signin?callbackUrl=%2Faccount">
            Sign in
          </LinkButton>
        </div>
      </main>
    );
  }
  const identityManaged = webAuth.publicConfiguration().kind === "central";
  return (
    <AccountShell sections={accountSections({ identityManaged })}>
      {children}
    </AccountShell>
  );
}
