import { BlockList, isIP } from "node:net";

const LOOPBACK_BITS = 8;
const IPV4 = 4;
const loopback = new BlockList();
loopback.addSubnet("127.0.0.0", LOOPBACK_BITS);
loopback.addAddress("::1", "ipv6");

// Whether a connection to `host` stays on this machine, so that nothing of it crosses a network.
export const isLocalHost = (host: string) => {
  if (host.toLowerCase() === "localhost" || isSocketPath(host)) {
    return true;
  }

  const version = isIP(host);

  return version !== 0 && loopback.check(host, version === IPV4 ? "ipv4" : "ipv6");
};

// The driver takes a host that starts with "/" as the directory of a Unix socket.
export const isSocketPath = (host: string) => host.startsWith("/");
