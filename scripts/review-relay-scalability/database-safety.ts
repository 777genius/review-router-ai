// Shared by setup and the destructive workload reset; accepts only this lab's
// two dedicated loopback targets, without URL options or a conflicting target.
export function requireRelayDatabaseUrl(
  value: string,
  configured: string | undefined = process.env.DATABASE_URL,
): URL {
  try {
    const parsed = new URL(value);
    if (
      ["postgres:", "postgresql:"].includes(parsed.protocol) &&
      ["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname) &&
      /^\/review_router_relay_(?:ci_)?test$/u.test(parsed.pathname) &&
      !parsed.search &&
      !parsed.hash &&
      configured !== undefined &&
      new URL(configured).href === parsed.href
    )
      return parsed;
  } catch {
    // Keep credentials and untrusted URL text out of diagnostic messages.
  }
  throw new Error("relay_load_requires_the_local_disposable_test_database");
}
