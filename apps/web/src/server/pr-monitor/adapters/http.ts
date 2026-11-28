import { unstable_rethrow } from "next/navigation";
import { prMonitorErrorStatus } from "./errors";
export const prMonitorPrivateHeaders = { "cache-control": "private, no-store" };

export function prMonitorErrorResponse(error: unknown): Response {
  unstable_rethrow(error);
  const status = prMonitorErrorStatus(error);
  const code =
    status === 401
      ? "pr_monitor_sign_in_required"
      : status === 403
        ? "pr_monitor_access_denied"
        : status === 400
          ? "pr_monitor_invalid_request"
          : "pr_monitor_unavailable";
  return Response.json(
    { error: code },
    { status, headers: prMonitorPrivateHeaders },
  );
}

export async function prMonitorJsonResponse(
  read: () => Promise<unknown>,
): Promise<Response> {
  try {
    return Response.json(await read(), { headers: prMonitorPrivateHeaders });
  } catch (error) {
    return prMonitorErrorResponse(error);
  }
}
