import { describe, expect, it } from "vitest";
import { trustedIpBucket } from "./ipBucket";

// Filing does not use this helper at present. It is kept, and covered, for later network limits.
describe("trustedIpBucket", () => {
  it.each([
    ["203.0.113.7", "203.0.113.7"],
    ["::ffff:203.0.113.7", "203.0.113.7"],
    ["::ffff:cb00:7107", "203.0.113.7"],
    ["0:0:0:0:0:FFFF:CB00:7107", "203.0.113.7"],
    ["2001:db8:1:2::1", "2001:db8:1:2::/64"],
    ["2001:0db8:0001:0002:0000:0000:0000:0002", "2001:db8:1:2::/64"],
    ["2001:DB8:1:2:aaaa:bbbb:cccc:dddd", "2001:db8:1:2::/64"],
    ["2001:db8:1:3::1", "2001:db8:1:3::/64"],
    ["2001:db8::1", "2001:db8:0:0::/64"],
    ["::1", "0:0:0:0::/64"],
  ])("puts %s in the bucket %s", (address, bucket) => {
    expect(trustedIpBucket(address)).toBe(bucket);
  });

  it.each([
    [" 203.0.113.7 , 198.51.100.4", "203.0.113.7"],
    ["203.0.113.7, not-an-ip", "203.0.113.7"],
    ["2001:db8:1:2::1, 2001:db8::1::2", "2001:db8:1:2::/64"],
  ])("reads only the first address of %s", (forwarded, bucket) => {
    expect(trustedIpBucket(forwarded)).toBe(bucket);
  });

  it.each([
    "", " ", " , 203.0.113.7", "not-an-ip", "203.0.113", "203.0.113.7:443", "[2001:db8::1]", "fe80::1%eth0", "999.1.1.1",
    "2001:db8::1::2", "::ffff:999.1.1.1", "198.51.100.007", "fe80::2%25eth1", "bad-first, 198.51.100.4",
  ])("gives no bucket for %j", forwarded => {
    expect(trustedIpBucket(forwarded)).toBeNull();
  });
});
