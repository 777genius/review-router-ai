import type { PersonalMutationReceipt } from "./personal-accounts";

export function errorText(status: string) {
  return status === "conflict"
    ? "This selection changed. Refresh and confirm a new selection."
    : status === "denied"
      ? "Your access changed. Refresh to see the actions still available."
      : status === "invalid"
        ? "Check your selection before continuing."
        : "Status unavailable. Check the original operation before trying again.";
}
export function receiptText(receipt: PersonalMutationReceipt) {
  if (receipt.remoteFenceDelivery === "remote_pending")
    return "Use revoked locally; gateway confirmation pending.";
  if (receipt.remoteFenceDelivery === "remote_applied")
    return "Use revoked; gateway confirmation received.";
  if (receipt.operation.available)
    return "Account attached. Choose it in Models to use it for reviews.";
  if (receipt.operation.phase === "rejected")
    return "Request declined. Refresh before making a new selection.";
  return "Request recorded; completion is not confirmed. Check status.";
}
export function isTerminalReceipt(receipt: PersonalMutationReceipt) {
  return (
    receipt.remoteFenceDelivery === "remote_applied" ||
    receipt.operation.phase === "rejected" ||
    receipt.operation.available
  );
}
