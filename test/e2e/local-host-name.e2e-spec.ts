import { describe, expect, it } from 'vitest'

import { hostNameOf, isLocalHostName } from '../../src/core/auth/local-host-name.js'

describe('isLocalHostName', () => {
  it.each([
    [undefined],
    [''],
    ['localhost'],
    ['localhost:8581'],
    ['127.0.0.1:8581'],
    ['192.168.1.10'],
    ['10.0.0.5:443'],
    ['[::1]:8581'],
    ['[fe80::1ff:fe23:4567:890a]'],
    ['homebridge'],
    ['raspberrypi:8581'],
    ['Homebridge.local:8581'],
    ['homebridge.local.'],
    ['pi.lan'],
    ['pi.home'],
    ['nas.internal:8581'],
    ['pi.home.arpa'],
    ['pi.localdomain'],
    ['hb.localhost:8581'],
  ])('lets %j through: a web page elsewhere cannot use it', (host) => {
    expect(isLocalHostName(host)).toBe(true)
  })

  it.each([
    ['evil.example.net'],
    ['evil.example.net:8581'],
    ['192.168.1.10.evil.net'],
    ['localhost.evil.net'],
    ['homebridge.local.evil.net'],
    ['evil.net.'],
    // Not a private name ending: only the end of the name counts, after a dot
    ['evil-local.com'],
    ['pi.ts.net'],
  ])('refuses %j: a name that can point anywhere', (host) => {
    expect(isLocalHostName(host)).toBe(false)
  })

  it.each([
    ['home.example.com', 'home.example.com'],
    ['home.example.com:8443', 'home.example.com'],
    ['home.example.com', 'home.example.com:443'],
    ['HOME.example.com', 'home.Example.com'],
  ])('lets the proxy host %j through when the request has %j', (proxyHost, host) => {
    expect(isLocalHostName(host, proxyHost)).toBe(true)
  })

  it('lets nothing else through because a proxy host is set', () => {
    expect(isLocalHostName('other.example.com', 'home.example.com')).toBe(false)
    expect(isLocalHostName('evil.net', '')).toBe(false)
  })

  it.each([
    ['Homebridge.Local:8581', 'homebridge.local'],
    ['192.168.1.10:8581', '192.168.1.10'],
    ['[FE80::1]:8581', 'fe80::1'],
    ['fe80::1', 'fe80::1'],
    ['name.', 'name'],
    [' name:80 ', 'name'],
  ])('reads the name out of %j', (host, expected) => {
    expect(hostNameOf(host)).toBe(expected)
  })
})
