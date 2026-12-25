const throttleRetries = 2;
const defaultRetryAfterMilliseconds = 2_000;
const maxRetryAfterMilliseconds = 8_000;

export type GitLabThrottleSleep = (milliseconds: number) => Promise<void>;

/** GitLab.com throttles a free-plan user in short bursts (429 with
 * Retry-After). A throttled read was not served, so wait and repeat it briefly.
 * Every other answer or failure is returned to the caller unchanged.
 * Once `signal` aborts, no further request is sent. */
export async function fetchGitLabReadThroughThrottle(
  request: () => Promise<Response>,
  sleep: GitLabThrottleSleep = (milliseconds) =>
    new Promise((resolve) => setTimeout(resolve, milliseconds)),
  signal?: AbortSignal,
): Promise<Response> {
  for (let attempt = 0; ; attempt += 1) {
    signal?.throwIfAborted();
    const response = await request();
    if (response.status !== 429 || attempt >= throttleRetries) return response;
    await response.body?.cancel().catch(() => {});
    await sleep(retryAfterMilliseconds(response));
  }
}

function retryAfterMilliseconds(response: Response): number {
  const seconds = Number(response.headers.get("retry-after"));
  const requested =
    Number.isFinite(seconds) && seconds > 0
      ? seconds * 1_000
      : defaultRetryAfterMilliseconds;
  return Math.min(requested, maxRetryAfterMilliseconds);
}
