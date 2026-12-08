export function readParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export function buildSetupSignInCallbackUrl(
  params: Record<string, string | string[] | undefined>,
): string {
  const callbackParams = new URLSearchParams();
  for (const key of ["installation_id", "setup_action"]) {
    const value = readParam(params[key]);
    if (value) callbackParams.set(key, value);
  }
  const query = callbackParams.toString();
  const callbackPath = query ? `/setup?${query}` : "/setup";
  return callbackPath;
}

export function buildSetupRefreshHref(input: {
  readonly installationId: string;
  readonly setupAction: string;
}): string {
  const query = new URLSearchParams();
  if (input.installationId) query.set("installation_id", input.installationId);
  query.set("setup_action", input.setupAction || "install");
  return `/setup?${query.toString()}`;
}
