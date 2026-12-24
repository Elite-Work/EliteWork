import { isIP } from "node:net";

/**
 * Shared network-safety helpers used by outbound clients (IPFS gateways and
 * webhook egress) to reject loopback, private, link-local, metadata, CGNAT,
 * multicast and reserved addresses.
 */

export function stripIpBracketsAndZone(rawHost: string): string {
  const trimmed = rawHost.trim().toLowerCase();
  const unbracketed =
    trimmed.startsWith("[") && trimmed.endsWith("]") ? trimmed.slice(1, -1) : trimmed;
  const zoneIndex = unbracketed.indexOf("%");
  return zoneIndex === -1 ? unbracketed : unbracketed.slice(0, zoneIndex);
}

export function isPrivateOrInternalIpv4Octets(octets: number[]): boolean {
  if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = octets;
  return (
    a === 0 || // "this" network (0.0.0.0/8)
    a === 10 || // RFC 1918 private (10.0.0.0/8)
    (a === 100 && b >= 64 && b <= 127) || // RFC 6598 CGNAT (100.64.0.0/10)
    a === 127 || // loopback (127.0.0.0/8)
    (a === 169 && b === 254) || // link-local & cloud metadata (169.254.0.0/16)
    (a === 172 && b >= 16 && b <= 31) || // RFC 1918 private (172.16.0.0/12)
    (a === 192 && b === 0 && c === 0) || // IETF protocol assignments (192.0.0.0/24)
    (a === 192 && b === 168) || // RFC 1918 private (192.168.0.0/16)
    (a === 198 && (b === 18 || b === 19)) || // benchmarking (198.18.0.0/15)
    a >= 224 // multicast (224.0.0.0/4) & reserved/broadcast (240.0.0.0/4)
  );
}

function parseIpv6Hextets(ip: string): number[] | null {
  const halves = ip.split("::");
  if (halves.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const out: number[] = [];
    for (const part of side.split(":")) {
      if (part.includes(".")) {
        const octets = part.split(".").map(Number);
        if (
          octets.length !== 4 ||
          octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
        ) {
          return null;
        }
        out.push(octets[0] * 256 + octets[1], octets[2] * 256 + octets[3]);
        continue;
      }
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      out.push(parseInt(part, 16));
    }
    return out;
  };

  const left = parseSide(halves[0]);
  if (!left) return null;
  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }
  const right = parseSide(halves[1]);
  if (!right) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

function extractIpv4OctetsFromHextets(hi: number, lo: number): number[] {
  return [Math.floor(hi / 256), hi % 256, Math.floor(lo / 256), lo % 256];
}

/**
 * Return true if an IP literal (IPv4 or IPv6, optionally bracketed) belongs to
 * loopback, private, link-local, metadata, CGNAT, multicast, or reserved ranges.
 */
export function isPrivateOrInternalIp(rawIp: string): boolean {
  const ip = stripIpBracketsAndZone(rawIp);
  const version = isIP(ip);
  if (version === 4) {
    return isPrivateOrInternalIpv4Octets(ip.split(".").map(Number));
  }
  if (version !== 6) {
    return false;
  }

  const h = parseIpv6Hextets(ip);
  if (!h) return true;

  const isAllZeroPrefix6 =
    h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0;
  // Unspecified (::), loopback (::1), or deprecated IPv4-compatible (::/96)
  if (isAllZeroPrefix6) {
    if (h[6] === 0 && (h[7] === 0 || h[7] === 1)) return true;
    return isPrivateOrInternalIpv4Octets(extractIpv4OctetsFromHextets(h[6], h[7]));
  }
  // IPv4-mapped (::ffff:0:0/96) — Node's URL parser normalizes ::ffff:127.0.0.1 to ::ffff:7f00:1
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff) {
    return isPrivateOrInternalIpv4Octets(extractIpv4OctetsFromHextets(h[6], h[7]));
  }
  // IPv4-translated (::ffff:0:0:0/96)
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0xffff && h[5] === 0) {
    return isPrivateOrInternalIpv4Octets(extractIpv4OctetsFromHextets(h[6], h[7]));
  }
  // NAT64 well-known / local-use prefixes (64:ff9b::/96, 64:ff9b:1::/48)
  if (
    h[0] === 0x0064 &&
    h[1] === 0xff9b &&
    (h[2] === 1 || (h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0))
  ) {
    return true;
  }
  // Discard-only prefix (0100::/64)
  if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) {
    return true;
  }
  // 6to4 tunneling (2002::/16) embeds IPv4 in hextets 1..2
  if (h[0] === 0x2002) {
    return isPrivateOrInternalIpv4Octets(extractIpv4OctetsFromHextets(h[1], h[2]));
  }
  // Teredo tunneling (2001::/32)
  if (h[0] === 0x2001 && h[1] === 0x0000) {
    return true;
  }
  // Unique Local Addresses (fc00::/7 — includes AWS IPv6 IMDS fd00:ec2::254)
  if (h[0] >= 0xfc00 && h[0] <= 0xfdff) {
    return true;
  }
  // Link-local unicast (fe80::/10)
  if (h[0] >= 0xfe80 && h[0] <= 0xfebf) {
    return true;
  }
  // Multicast (ff00::/8)
  if (h[0] >= 0xff00) {
    return true;
  }

  return false;
}
