import type {
  AccountLifecycleRequest,
  AccountLifecycleView,
} from "./account-lifecycle-request";
import { accountsCopy } from "../../../public";

export type Action = AccountLifecycleRequest["action"];

export const terminal = (receipt: AccountLifecycleView | undefined) =>
  !!receipt &&
  (receipt.phase === "rejected" ||
    (receipt.phase === "applied" &&
      (receipt.action !== "delete" || receipt.closureComplete)));

export const actionText = (action: Action) =>
  action === "suspend"
    ? accountsCopy.suspend
    : action === "resume"
      ? accountsCopy.resume
      : accountsCopy.deleteConnection;

export function resultText(
  receipt: AccountLifecycleView | undefined,
  action?: Action,
): string {
  if (receipt?.phase === "rejected")
    return "Change rejected. Refresh the details before confirming again.";
  if (
    receipt?.action === "delete" &&
    receipt.phase === "applied" &&
    receipt.closureComplete
  )
    return "Connection removed; cleanup and end of use confirmed.";
  if (receipt?.action === "delete" || action === "delete")
    return "Removing… Completion of removal and cleanup is not confirmed yet.";
  if (receipt?.phase === "applied")
    return receipt.action === "resume"
      ? "Connection enabled. Only current access permissions apply."
      : "Connection disabled. Credentials and permissions preserved.";
  return "Outcome not confirmed yet. Checking the original operation; no resubmission is made.";
}
