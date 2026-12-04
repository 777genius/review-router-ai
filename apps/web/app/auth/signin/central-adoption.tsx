import Link from "next/link";
import { Button } from "@reviewrouter/ui";
import { CentralSignInButton } from "./central-sign-in-button";

export function CentralAdoption({
  intent,
  callbackUrl,
}: {
  readonly intent?: string;
  readonly callbackUrl: string;
}): React.ReactElement {
  const ready = intent !== undefined;
  return (
    <div className="mt-8 border-t border-cyan-200/15 pt-6">
      <h2 className="text-lg font-semibold text-cyan-50">
        {ready ? "Connect your existing account" : "Already use ReviewRouter?"}
      </h2>
      <p className="mb-4 mt-2 text-sm leading-6 text-slate-300">
        {ready
          ? "Continue with the Identity account you want to use. Connecting keeps your existing workspaces, permissions and repository connections."
          : "Connect your existing GitHub account to Identity to keep your workspaces and repository connections. You will confirm both accounts."}
      </p>
      {ready ? (
        <>
          <CentralSignInButton
            callbackUrl={callbackUrl}
            choice="adopt-existing"
            adoptionIntent={intent}
          >
            Continue with Identity and connect
          </CentralSignInButton>
          <Link
            href={`/auth/signin?callbackUrl=${encodeURIComponent(callbackUrl)}`}
            className="mt-3 inline-block text-sm text-cyan-200 underline underline-offset-4"
          >
            Cancel and return to sign-in
          </Link>
        </>
      ) : (
        <form action="/api/auth/adoption" method="post">
          <input type="hidden" name="callbackUrl" value={callbackUrl} />
          <Button
            type="submit"
            variant="outline"
            size="lg"
            className="w-full whitespace-normal rounded-2xl"
          >
            Connect an existing GitHub account
          </Button>
        </form>
      )}
    </div>
  );
}
