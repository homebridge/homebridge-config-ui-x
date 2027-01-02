import type { HomebridgeServiceHelper } from '../../src/bin/hb-service.js'

import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { Readable } from 'node:stream'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { NSSM_SHA256, NSSM_VERSION, Win32Installer } from '../../src/bin/platforms/win32.js'

const { get, arch } = vi.hoisted(() => ({
  get: vi.fn(),
  arch: vi.fn(),
}))

vi.mock('axios', () => ({
  default: { get },
}))

vi.mock('node:os', async importOriginal => ({
  ...await importOriginal<typeof import('node:os')>(),
  arch,
}))

const file = Buffer.from('not really nssm.exe')

describe('HbService Win32Installer nssm download (e2e)', () => {
  let storagePath: string
  let error: ReturnType<typeof vi.fn>
  let installer: any

  beforeEach(async () => {
    storagePath = await mkdtemp(join(tmpdir(), 'hb-nssm-'))
    error = vi.fn()
    installer = new Win32Installer({
      storagePath,
      logger: {
        log: vi.fn(),
        error,
      },
    } as unknown as HomebridgeServiceHelper)
    arch.mockReturnValue('x64')
    get.mockImplementation(async () => ({
      data: Readable.from([file]),
    }))
    vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Error(`process.exit(${code})`)
    })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    get.mockReset()
    await rm(storagePath, { recursive: true, force: true })
  })

  it('names a sha-256 for each build of the release', () => {
    expect(Object.keys(NSSM_SHA256).sort()).toEqual(['arm64', 'ia32', 'x64'])
    for (const checksum of Object.values(NSSM_SHA256)) {
      expect(checksum).toMatch(/^[a-f0-9]{64}$/)
    }
  })

  it('downloads the build for this processor from one fixed release, not the latest', async () => {
    vi.spyOn(NSSM_SHA256 as any, 'x64', 'get').mockReturnValue(createHash('sha256').update(file).digest('hex'))

    const nssmPath = await installer.downloadNssm()

    expect(get.mock.calls[0][0]).toBe(`https://github.com/homebridge/nssm/releases/download/${NSSM_VERSION}/nssm_x64.exe`)
    expect(nssmPath).toBe(join(storagePath, 'nssm.exe'))
    expect(await readFile(nssmPath)).toEqual(file)
    expect(await readdir(storagePath)).toEqual(['nssm.exe'])
  })

  it('does not keep a download that does not match its checksum', async () => {
    // The real checksum of x64 is not the one of this made-up file
    await expect(installer.downloadNssm()).rejects.toThrow('process.exit(1)')

    expect(error).toHaveBeenCalledWith(expect.stringContaining('does not match its checksum'))
    expect(await readdir(storagePath)).toEqual([])
  })

  it('does not keep a download that breaks off part way', async () => {
    get.mockImplementation(async () => ({
      data: new Readable({
        read() {
          this.destroy(new Error('socket hang up'))
        },
      }),
    }))

    await expect(installer.downloadNssm()).rejects.toThrow('process.exit(1)')

    expect(await readdir(storagePath)).toEqual([])
  })

  it('stops when there is no build for this processor', async () => {
    arch.mockReturnValue('mips')

    await expect(installer.downloadNssm()).rejects.toThrow('process.exit(1)')

    expect(get).not.toHaveBeenCalled()
  })
})
