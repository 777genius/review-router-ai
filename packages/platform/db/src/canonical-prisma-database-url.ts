/** Prisma's migration engine does not honor libpq's PGTZ environment setting. */
export function canonicalPrismaDatabaseUrl(databaseUrl: string | URL): string {
  const url = new URL(databaseUrl);
  const startupOptions = url.searchParams.get("options") ?? "";
  url.searchParams.set("options", `${startupOptions} -c timezone=UTC`.trim());
  return url.toString();
}
