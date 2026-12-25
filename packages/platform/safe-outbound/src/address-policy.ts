import { BlockList, isIP } from "node:net";

export type AddressPolicy = (address: string) => boolean;

const specialIpv4 = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const;

// Carved out of global unicast: protocol assignments (Teredo among them),
// documentation and 6to4, which embeds an arbitrary IPv4 address.
const specialIpv6 = [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const;

/**
 * A public unicast address outside `deniedCidrs` (our own public addresses).
 * IPv6 is allowed only inside 2000::/3, which leaves out loopback, link-local,
 * ULA, multicast, IPv4-mapped and NAT64.
 */
export function createPublicAddressPolicy(input: {
  readonly deniedCidrs: readonly string[];
}): AddressPolicy {
  const blocked = new BlockList();
  for (const [network, prefix] of specialIpv4)
    blocked.addSubnet(network, prefix, "ipv4");
  for (const [network, prefix] of specialIpv6)
    blocked.addSubnet(network, prefix, "ipv6");
  for (const cidr of input.deniedCidrs) addDeniedCidr(blocked, cidr);
  const globalUnicast = new BlockList();
  globalUnicast.addSubnet("2000::", 3, "ipv6");

  return (address) => {
    const family = isIP(address);
    if (family === 4) return !blocked.check(address, "ipv4");
    if (family === 6)
      return (
        !address.includes("%") &&
        globalUnicast.check(address, "ipv6") &&
        !blocked.check(address, "ipv6")
      );
    return false;
  };
}

function addDeniedCidr(blocked: BlockList, cidr: string): void {
  const [network = "", prefix, ...rest] = cidr.trim().split("/");
  const family = isIP(network);
  const bits =
    prefix === undefined ? (family === 4 ? 32 : 128) : Number(prefix);
  if (
    family === 0 ||
    rest.length > 0 ||
    prefix === "" ||
    !Number.isInteger(bits) ||
    bits < 1 ||
    bits > (family === 4 ? 32 : 128)
  )
    throw new Error("safe_outbound_denied_cidr_invalid");
  blocked.addSubnet(network, bits, family === 4 ? "ipv4" : "ipv6");
}
