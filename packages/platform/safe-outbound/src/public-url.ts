import { isIP } from "node:net";
import { SafeOutboundError } from "./safe-outbound-error";

/**
 * Accepts only `https` on port 443 to a DNS name. `URL` already turns decimal,
 * octal and hex IPv4 forms into dotted quads, so the IP check covers them.
 */
export function parsePublicHttpsUrl(input: string | URL): URL {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new SafeOutboundError("url_invalid");
  }
  const host = url.hostname;
  if (
    url.protocol !== "https:" ||
    url.port !== "" ||
    url.username !== "" ||
    url.password !== "" ||
    host.startsWith("[") ||
    isIP(host) !== 0 ||
    !/^(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z0-9-]*[a-z][a-z0-9-]*$/.test(
      host,
    )
  )
    throw new SafeOutboundError("url_invalid");
  return url;
}
