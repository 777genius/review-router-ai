const throttleRetries = 2;
const defaultRetryAfterMilliseconds = 2_000;
const maxRetryAfterMilliseconds = 8_000;
const outageStatuses: ReadonlySet<number> = new Set([500, 502, 503, 504]);
const outageRetryMilliseconds = [300, 1_000] as const;

export type GitLabThrottleSleep = (milliseconds: number) => Promise<void>;

const sleepFor: GitLabThrottleSleep = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

/** GitLab.com answers a small share of reads with a gateway error or a dropped
 * connection. Repeat such a read twice, quickly, so one blip is not reported as
 * a missing revision. The last answer or failure reaches the caller unchanged,
 * and a timed-out or aborted read is never repeated. Use it for reads only. */
export async function fetchGitLabReadThroughOutage(
  request: () => Promise<Response>,
  sleep: GitLabThrottleSleep = sleepFor,
  signal?: AbortSignal,
): Promise<Response> {
  for (const milliseconds of outageRetryMilliseconds) {
    signal?.throwIfAborted();
    try {
      const response = await request();
      if (!outageStatuses.has(response.status)) return response;
      await response.body?.cancel().catch(() => {});
    } catch (error) {
      // Fetch reports a connection failure as TypeError; aborts, timeouts and
      // refused redirects or addresses keep their own meaning.
      if (!isConnectionFailure(error)) throw error;
    }
    await sleep(milliseconds);
  }
  signal?.throwIfAborted();
  return request();
}

/** GitLab.com throttles a free-plan user in short bursts (429 with
 * Retry-After). A throttled read was not served, so wait and repeat it briefly.
 * A brief outage is repeated as well; every other answer or failure is
 * returned to the caller unchanged.
 * Once `signal` aborts, no further request is sent. */
export async function fetchGitLabReadThroughThrottle(
  request: () => Promise<Response>,
  sleep: GitLabThrottleSleep = sleepFor,
  signal?: AbortSignal,
): Promise<Response> {
  for (let attempt = 0; ; attempt += 1) {
    signal?.throwIfAborted();
    const response = await fetchGitLabReadThroughOutage(request, sleep, signal);
    if (response.status !== 429 || attempt >= throttleRetries) return response;
    await response.body?.cancel().catch(() => {});
    await sleep(retryAfterMilliseconds(response));
  }
}

const connectionFailureCodes: ReadonlySet<string> = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "EPIPE",
  "UND_ERR_SOCKET",
]);

function isConnectionFailure(error: unknown): boolean {
  if (!(error instanceof TypeError)) return false;
  const cause: unknown = error.cause;
  return (
    typeof cause === "object" &&
    cause !== null &&
    "code" in cause &&
    typeof cause.code === "string" &&
    connectionFailureCodes.has(cause.code)
  );
}

function retryAfterMilliseconds(response: Response): number {
  const seconds = Number(response.headers.get("retry-after"));
  const requested =
    Number.isFinite(seconds) && seconds > 0
      ? seconds * 1_000
      : defaultRetryAfterMilliseconds;
  return Math.min(requested, maxRetryAfterMilliseconds);
}
