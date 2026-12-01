/** Drain the real Next script responses during the existing bounded fixture boot. */
export async function warmNextClientScripts(
  html: string,
  appUrl: string,
  signal: AbortSignal,
  warmed: Set<string>,
): Promise<void> {
  const origin = new URL(appUrl).origin;
  // Validate the complete source set before issuing any fixture request.
  const urls = clientScriptSources(html).map((source) =>
    staticScriptUrl(source, appUrl, origin),
  );
  for (const url of urls) {
    if (warmed.has(url.href)) continue;
    const response = await fetch(url, { redirect: "error", signal });
    if (!response.ok)
      throw new Error("accounts_reference_e2e_client_script_unavailable");
    await response.arrayBuffer();
    warmed.add(url.href);
  }
}

function clientScriptSources(html: string): readonly string[] {
  const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/gu)];
  if (scripts.length === 0)
    throw new Error("accounts_reference_e2e_client_scripts_missing");
  const sources = scripts.map((match) => {
    const source = match[1];
    if (!source)
      throw new Error("accounts_reference_e2e_client_script_invalid");
    return source;
  });
  const flight: string[] = [];
  for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gu)) {
    const body = match[1]?.trim() ?? "";
    if (!body.startsWith("self.__next_f.push(")) continue;
    const call = /^self\.__next_f\.push\((\[[\s\S]*\])\);?$/u.exec(body);
    if (!call?.[1])
      throw new Error("accounts_reference_e2e_client_flight_invalid");
    const frame: unknown = JSON.parse(call[1]);
    if (!Array.isArray(frame))
      throw new Error("accounts_reference_e2e_client_flight_invalid");
    if (frame[0] !== 1) continue;
    if (frame.length !== 2 || typeof frame[1] !== "string")
      throw new Error("accounts_reference_e2e_client_flight_invalid");
    flight.push(frame[1]);
  }
  // Next can split a Flight string token across inline frames. Decode only JSON;
  // neither the inline scripts nor their module references are evaluated.
  for (const match of flight.join("").matchAll(/"(?:\\.|[^"\\])*"/gu)) {
    const source: unknown = JSON.parse(match[0]);
    if (typeof source !== "string" || !source.includes("static/chunks/"))
      continue;
    if (source.includes("?") || source.includes("#") || !source.endsWith(".js"))
      throw new Error("accounts_reference_e2e_client_script_outside_fixture");
    sources.push(source.startsWith("static/") ? `/_next/${source}` : source);
  }
  return sources;
}

function staticScriptUrl(source: string, appUrl: string, origin: string): URL {
  const value = source.replaceAll("&amp;", "&");
  const rawPath = value.split(/[?#]/u, 1)[0] ?? "";
  const decodedPath = decodeURIComponent(rawPath);
  // Check before URL removes dot segments; reject encoded separators and
  // repeated encoding so a server cannot reinterpret the static-only boundary.
  if (
    rawPath.includes("\\") ||
    /%(?:2f|5c)/iu.test(rawPath) ||
    decodedPath.includes("%") ||
    decodedPath.split("/").some((part) => part === "." || part === "..")
  )
    throw new Error("accounts_reference_e2e_client_script_outside_fixture");
  const url = new URL(value, appUrl);
  if (
    url.origin !== origin ||
    url.username ||
    url.password ||
    !url.pathname.startsWith("/_next/static/")
  )
    throw new Error("accounts_reference_e2e_client_script_outside_fixture");
  return url;
}
