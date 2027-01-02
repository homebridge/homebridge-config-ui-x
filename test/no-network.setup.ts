import net from 'node:net'
import process from 'node:process'

/**
 * The tests must not use the network.
 *
 * A test that asks the real npm registry or GitHub passes or fails with the weather: a slow answer, a rate limit or
 * a changed search result fails a release for no fault of the code. The accessories tests also found real HomeKit
 * bridges on the network of whoever ran them, and connected to them. So every connection to another machine fails
 * at once here, as it would with no network, and a test that needs an answer has to give a fake one.
 *
 * Connections to this machine (the test servers) and to pipes are left alone.
 */
const local = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '::ffff:127.0.0.1',
  '0.0.0.0',
  '::',
])

const connect = net.Socket.prototype.connect

net.Socket.prototype.connect = function (this: net.Socket, ...args: any[]) {
  // net.connect() passes its arguments on already normalised, as an array in an array
  const first = Array.isArray(args[0])
    ? args[0][0]
    : args[0]
  const options = typeof first === 'object' && first !== null
    ? first
    : {}
  const isPipe = typeof first === 'string' || !!options.path
  const host: string | undefined = options.host

  if (!isPipe && host !== undefined && !local.has(host)) {
    const error = Object.assign(new Error(`connect ECONNREFUSED ${host}: the tests must not use the network (see test/no-network.setup.ts)`), {
      code: 'ECONNREFUSED',
      syscall: 'connect',
      address: host,
    })
    process.nextTick(() => this.destroy(error))
    return this
  }

  return (connect as any).apply(this, args)
} as typeof connect
