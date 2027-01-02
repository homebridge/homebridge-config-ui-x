import { isIP } from 'node:net'

/**
 * The ends of host names that are only ever used inside a home or office network. Nobody can register a name
 * under one of them on the internet: they are reserved, or were never given out.
 */
const PRIVATE_NAME_ENDINGS = [
  '.local',
  '.localhost',
  '.lan',
  '.home',
  '.internal',
  '.home.arpa',
  '.localdomain',
  '.test',
]

/**
 * The name in a `Host` header or a `proxyHost` setting: no port, no brackets around an IPv6 address, lower case.
 * @param host - e.g. `Homebridge.local:8581`, `192.168.1.10:8581`, `[fe80::1]:8581`
 */
export function hostNameOf(host: string): string {
  const value = host.trim().toLowerCase()
  if (value.startsWith('[')) {
    const end = value.indexOf(']')
    return end === -1
      ? value
      : value.slice(1, end)
  }
  // One colon is the port. More than one is an IPv6 address with no brackets, which has no port to take off
  const colon = value.indexOf(':')
  const name = colon !== -1 && colon === value.lastIndexOf(':')
    ? value.slice(0, colon)
    : value
  return name.endsWith('.')
    ? name.slice(0, -1)
    : name
}

/**
 * Whether a request came in under a name that a page on the internet cannot point at this server.
 *
 * The attack this stops is DNS rebinding. Someone on the same network as the server opens a web page of an
 * attacker, at a name the attacker owns. The attacker then makes that name point at the address of this server,
 * and the page, still open, calls the API here as if it were its own site. The browser sends the name of the
 * attacker as the `Host`. An endpoint that needs no login then hands that page an admin token.
 *
 * It cannot be done with an IP address, a name with no dot, or a name that only exists inside a network, so those
 * are let through, with the name set as `ui.proxyHost` for a UI that is opened through a name of its own.
 * @param host - the `Host` header of the request, if it has one
 * @param proxyHost - the `ui.proxyHost` setting
 */
export function isLocalHostName(host: string | undefined, proxyHost?: string): boolean {
  // A browser always sends the name, so a request without one is not from a web page
  if (!host) {
    return true
  }

  const name = hostNameOf(host)
  if (!name || isIP(name) !== 0 || !name.includes('.')) {
    return true
  }
  if (PRIVATE_NAME_ENDINGS.some(ending => name.endsWith(ending))) {
    return true
  }
  return !!proxyHost && hostNameOf(proxyHost) === name
}
