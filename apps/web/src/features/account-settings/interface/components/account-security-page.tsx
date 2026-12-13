import { LinkButton } from "@reviewrouter/ui";
import { webAuth } from "../../../auth/server";
import {
  AccountPageHeader,
  AccountRow,
  AccountRows,
} from "./account-primitives";

export function AccountSecurityPage(): React.ReactElement {
  const configuration = webAuth.publicConfiguration();
  if (configuration.kind !== "central") {
    return (
      <>
        <AccountPageHeader
          title="Sign-in & security"
          description="You sign in directly with GitHub or GitLab, so there is nothing to configure here. Manage your password and two-factor authentication with that provider."
        />
      </>
    );
  }
  const { linkedAccounts, signingIn, deviceActivity } =
    configuration.accountManagement;
  return (
    <>
      <AccountPageHeader
        title="Sign-in & security"
        description="These settings belong to your shared sign-in account, so they open on the Identity site. Use your browser's back button to return here."
      />
      <AccountRows>
        <AccountRow
          title="Linked accounts"
          description="Add GitHub or GitLab as another way to sign in and still reach this account. This only changes how you sign in; repositories are connected separately."
          action={
            <LinkButton href={linkedAccounts} variant="outline" size="sm">
              Manage linked accounts
            </LinkButton>
          }
        />
        <AccountRow
          title="Password & two-factor"
          description="Set a password and an authenticator app as a second step, so signing in does not depend only on GitHub or GitLab."
          action={
            <LinkButton href={signingIn} variant="outline" size="sm">
              Open sign-in settings
            </LinkButton>
          }
        />
        <AccountRow
          title="Devices"
          description="See where you are signed in and end sessions you no longer use."
          action={
            <LinkButton href={deviceActivity} variant="outline" size="sm">
              View devices
            </LinkButton>
          }
        />
      </AccountRows>
    </>
  );
}
