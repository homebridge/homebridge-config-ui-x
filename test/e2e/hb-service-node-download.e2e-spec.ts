import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { Readable } from 'node:stream'

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { findChecksum, sha256OfFile } from '../../src/bin/node-download.js'

const { get } = vi.hoisted(() => ({
  get: vi.fn(),
}))

vi.mock('axios', () => ({
  default: { get },
}))

// The spinner writes to the terminal
vi.mock('ora', () => ({
  default: () => {
    const spinner = {
      text: '',
      start: () => spinner,
      succeed: vi.fn(),
      fail: vi.fn(),
    }
    return spinner
  },
}))

const fileName = 'node-v24.11.0-linux-arm64.tar.gz'
const downloadUrl = `https://nodejs.org/dist/v24.11.0/${fileName}`
const archive = Buffer.from('not really a tarball')
const checksum = createHash('sha256').update(archive).digest('hex')

describe('hb-service update-node download', () => {
  const argv = process.argv
  let HomebridgeServiceHelper: typeof import('../../src/bin/hb-service.js').HomebridgeServiceHelper
  const downloaded: string[] = []

  beforeAll(async () => {
    // Importing hb-service runs its command line: with no command it only prints the help
    process.argv = ['node', 'hb-service']
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    vi.spyOn(process, 'exit').mockImplementation((() => {}) as any)
    ;({ HomebridgeServiceHelper } = await import('../../src/bin/hb-service.js'))
    vi.restoreAllMocks()
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    get.mockReset()
    for (const file of downloaded.splice(0)) {
      await rm(dirname(file), { recursive: true, force: true })
    }
  })

  afterAll(() => {
    process.argv = argv
  })

  // What nodejs.org answers: the archive as a stream, and the checksum file as text
  function serve(shasums: string, body: Buffer = archive) {
    get.mockImplementation(async (url: string) => url.endsWith('SHASUMS256.txt')
      ? { data: shasums }
      : {
          data: Readable.from([body]),
        })
  }

  async function download(): Promise<string> {
    vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Error(`process.exit(${code})`)
    })
    const helper = Object.create(HomebridgeServiceHelper.prototype) as any
    const file = await helper.downloadNodejs(downloadUrl)
    downloaded.push(file)
    return file
  }

  it('keeps a download that matches the checksum nodejs.org names for it', async () => {
    serve(`${'0'.repeat(64)}  node-v24.11.0-headers.tar.gz\n${checksum}  ${fileName}\n`)

    const file = await download()

    expect(await readFile(file)).toEqual(archive)
    expect(get.mock.calls.map(([url]) => url)).toEqual([
      downloadUrl,
      'https://nodejs.org/dist/v24.11.0/SHASUMS256.txt',
    ])
  })

  it('refuses a download that does not match its checksum', async () => {
    // Cut short, or changed on the way: it must never reach the step that unpacks it over Node.js
    serve(`${checksum}  ${fileName}\n`, archive.subarray(0, 5))

    await expect(download()).rejects.toThrow('process.exit(1)')
  })

  it('refuses a download when the checksum file does not name it', async () => {
    serve(`${checksum}  node-v24.11.0-linux-x64.tar.gz\n`)

    await expect(download()).rejects.toThrow('process.exit(1)')
  })

  it('refuses a download that breaks off part way', async () => {
    get.mockImplementation(async (url: string) => url.endsWith('SHASUMS256.txt')
      ? { data: `${checksum}  ${fileName}\n` }
      : {
          data: new Readable({
            read() {
              this.destroy(new Error('socket hang up'))
            },
          }),
        })

    await expect(download()).rejects.toThrow('process.exit(1)')
  })

  describe('findChecksum', () => {
    it('finds the checksum of the named file only', () => {
      const shasums = `${'a'.repeat(64)}  ${fileName}.sig\n${'b'.repeat(64)}  ${fileName}\n`

      expect(findChecksum(shasums, fileName)).toBe('b'.repeat(64))
    })

    it('finds nothing in a page that is not a checksum file', () => {
      expect(findChecksum('<html>Not found</html>', fileName)).toBeUndefined()
      expect(findChecksum(`tooshort  ${fileName}\n`, fileName)).toBeUndefined()
    })
  })

  it('works out the sha-256 of a file', async () => {
    const file = join(tmpdir(), `hb-sha-${process.pid}.bin`)
    await writeFile(file, archive)

    expect(await sha256OfFile(file)).toBe(checksum)
    await rm(file)
  })
})
