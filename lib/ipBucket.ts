import { isIP } from "node:net";

/**
 * Rate-limit bucket for the first address of a trusted forwarding header: an IPv4 address
 * (also when IPv4-mapped) or the /64 of an IPv6 address. Null when that address is malformed.
 */
export function trustedIpBucket(raw: string): string | null {
  const first = raw.split(",", 1)[0].trim();
  if (first.includes("%")) return null;
  const family = isIP(first);
  if (family === 4) return first;
  if (family !== 6) return null;
  let host: string;
  try {
    host = new URL(`http://[${first}]/`).hostname.slice(1, -1);
  } catch {
    return null;
  }
  const [head, tail = []] = host.split("::").map(part => (part ? part.split(":") : []));
  const gap = Array<string>(8 - head.length - tail.length).fill("0");
  const h = [...head, ...gap, ...tail].map(part => parseInt(part, 16));
  if (h.slice(0, 5).every(part => part === 0) && h[5] === 0xffff) {
    return `${h[6] >> 8}.${h[6] & 255}.${h[7] >> 8}.${h[7] & 255}`;
  }
  return `${h.slice(0, 4).map(part => part.toString(16)).join(":")}::/64`;
}
