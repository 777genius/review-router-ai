import { AccountUsageWarning } from "../../../../../account-metadata/ui";
import type { AccountUsageView } from "../../../../../account-metadata/public";
import { accountsCopy } from "../../../../public";

export function AccountLifecycleDeleteWarning({
  usage,
  accessSummary,
}: {
  usage: AccountUsageView | undefined;
  accessSummary:
    | { organizationCount: number; hasRestrictedAccess: boolean }
    | undefined;
}) {
  return (
    <>
      {usage ? (
        <AccountUsageWarning usage={usage} />
      ) : (
        <p className="mt-3 text-sm text-amber-200">
          Removal may stop CI and reviews. Check repository secrets and the
          account selected in Model everywhere this connection is used.
        </p>
      )}
      {accessSummary ? (
        <p className="mt-3 text-sm">
          Organizations with visible access:{" "}
          {accessSummary.organizationCount}.
          {accessSummary.hasRestrictedAccess ? ` ${accountsCopy.privacy}.` : ""}
        </p>
      ) : null}
    </>
  );
}
