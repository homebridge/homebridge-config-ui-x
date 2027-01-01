import process from 'node:process'

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

const { get } = vi.hoisted(() => ({
  get: vi.fn(),
}))

vi.mock('axios', () => ({
  default: { get },
}))

describe('hb-service update-node on synology', () => {
  const argv = process.argv
  const arch = process.arch
  let HomebridgeServiceHelper: typeof import('../../src/bin/hb-service.js').HomebridgeServiceHelper

  beforeAll(async () => {
    // Importing hb-service runs its command line: with no command it only prints the help
    process.argv = ['node', 'hb-service']
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    vi.spyOn(process, 'exit').mockImplementation((() => {}) as any)
    ;({ HomebridgeServiceHelper } = await import('../../src/bin/hb-service.js'))
    vi.restoreAllMocks()
  })

  afterEach(() => {
    Object.defineProperty(process, 'arch', { value: arch, configurable: true })
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  afterAll(() => {
    process.argv = argv
  })

  it.each([
    ['no version', null, 'x64'],
    ['a version', '26', 'x64'],
    // Regression: nodejs.org has no 32-bit build of v26, so this advised "update-node 22". Synology makes its own
    ['a version that nodejs.org does not build for 32-bit arm', '26', 'arm'],
  ])('points to package center when asked for %s', async (_label, requested, cpu) => {
    vi.stubEnv('HOMEBRIDGE_SYNOLOGY_PACKAGE', '1')
    Object.defineProperty(process, 'arch', { value: cpu, configurable: true })
    vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Error(`process.exit(${code})`)
    })
    get.mockResolvedValue({
      data: [
        { version: 'v26.15.1', lts: 'Wren', modules: '147' },
      ],
    })
    const error = vi.fn()
    const helper = Object.create(HomebridgeServiceHelper.prototype) as any
    Object.assign(helper, {
      _logger: {
        error,
        log: vi.fn(),
      },
      installer: {
        updateNodejs: vi.fn(),
      },
    })

    await expect(helper.checkForNodejsUpdates(requested)).rejects.toThrow('process.exit(1)')

    expect(error).toHaveBeenCalledOnce()
    expect(error.mock.calls[0][0]).toContain('Package Center')
    // The package can run on more than one Node.js version, so the message must not name one
    expect(error.mock.calls[0][0]).not.toMatch(/v\d/)
    expect(helper.installer.updateNodejs).not.toHaveBeenCalled()
  })
})
