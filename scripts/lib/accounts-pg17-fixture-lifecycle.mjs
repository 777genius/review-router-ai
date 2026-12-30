/** Run all cleanups even if setup or another cleanup fails. */
export async function withAccountsFixtureCleanup(work, cleanups) {
  let value;
  let primary;
  let failed = false;
  try {
    value = await work();
  } catch (error) {
    primary = error;
    failed = true;
  }
  const failures = [];
  for (const cleanup of cleanups) {
    try {
      await cleanup();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length) {
    if (failed)
      throw new AggregateError(
        [primary, ...failures],
        "accounts_fixture_failed_and_cleanup_failed",
        { cause: primary },
      );
    throw new AggregateError(failures, "accounts_fixture_cleanup_failed");
  }
  if (failed) throw primary;
  return value;
}
