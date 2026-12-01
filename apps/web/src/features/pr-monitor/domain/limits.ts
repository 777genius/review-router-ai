export const prMonitorPullRequestNumberMax = 999_999_999;

export function isPrMonitorPullRequestNumber(
  value: unknown,
): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 1 &&
    value <= prMonitorPullRequestNumberMax
  );
}

export function parsePrMonitorPullRequestNumber(
  value: string,
): number | null {
  if (!/^[1-9]\d*$/.test(value)) return null;
  const parsed = Number(value);
  return isPrMonitorPullRequestNumber(parsed) ? parsed : null;
}
