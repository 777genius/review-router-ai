import { consumeApiKeySetupIntent } from "../../provider-catalog/public";

/** Clear the one-shot dialog hint so a reload does not open the dialog again. */
export function consumeAddProviderDialogQuery(): void {
  if (typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get("dialog") !== "add-provider") return;
    url.searchParams.delete("dialog");
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`,
    );
  } catch {
    // Keep the dialog open even if history cannot be updated.
  }
}

/** Consume all one-shot provider dialog hints after the dialog opens. */
export function consumeProviderSetupDialogQueries(): void {
  consumeApiKeySetupIntent();
  consumeAddProviderDialogQuery();
}
