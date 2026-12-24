import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { readStartupOptions } from '../../src/bin/startup-options.js'

describe('hb-service startup options', () => {
  let dir: string
  let path: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'hb-startup-options-'))
    path = join(dir, 'startup.json')
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('reads the saved options', async () => {
    await writeFile(path, '{ "insecureMode": false }')
    expect(await readStartupOptions(path)).toEqual({ insecureMode: false })
  })

  it('returns undefined when there is no file', async () => {
    expect(await readStartupOptions(path)).toBeUndefined()
  })

  it.each([
    ['broken json', '{ "insecureMode": fal'],
    ['an empty file', ''],
    ['a list', '[]'],
    ['null', 'null'],
  ])('throws for %s', async (_label, body) => {
    await writeFile(path, body)
    await expect(readStartupOptions(path, 2, 1)).rejects.toThrow()
  })

  it('throws for a path it can not read as a file', async () => {
    await expect(readStartupOptions(dir, 2, 1)).rejects.toMatchObject({ code: 'EISDIR' })
  })

  it('tries again when the first read fails', async () => {
    await writeFile(path, '{ "insecureMode": fal')
    const options = readStartupOptions(path, 50, 20)
    setTimeout(() => void writeFile(path, '{ "insecureMode": false }'), 50)
    expect(await options).toEqual({ insecureMode: false })
  })
})
