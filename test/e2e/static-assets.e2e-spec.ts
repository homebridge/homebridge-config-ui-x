import type { FastifyInstance } from 'fastify'

import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'

import fastifyStatic from '@fastify/static'
import fastify from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { compressUiAssets, MIN_SIZE } from '../../scripts/compress-ui-assets.mjs'
import { staticAssetOptions } from '../../src/core/static-assets.js'

/**
 * The files of the UI are sent as a gzip copy that the build wrote next to them, so that the server (often a
 * Raspberry Pi) does no compression work on a request. These tests run the real build step on a small folder,
 * and serve it with the real options of the server.
 */
describe('compressed copies of the UI files', () => {
  let root: string
  let app: FastifyInstance

  // Text that gzip makes much smaller, and long enough to be worth a copy
  const script = `console.log('the homebridge ui')\n`.repeat(200)
  const page = `<!doctype html><html><body>${'<p>homebridge</p>'.repeat(200)}</body></html>`
  // Bytes that gzip cannot make smaller, like an image
  const image = randomBytes(4096)

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'hb-ui-static-'))
    await writeFile(join(root, 'index.html'), page)
    await writeFile(join(root, 'main-ABCDEFGH.js'), script)
    await writeFile(join(root, 'manifest.webmanifest'), JSON.stringify({
      name: 'Homebridge',
      icons: Array.from({ length: 300 }).fill('icon.png'),
    }))
    await writeFile(join(root, 'tiny.js'), 'export {}')
    await writeFile(join(root, 'logo.png'), image)
    // Text by its name, but nothing gzip can shrink: the copy would only make the package bigger
    await writeFile(join(root, 'noise.txt'), image)
    // A copy left from an earlier build of a file that has changed since
    await writeFile(join(root, 'tiny.js.gz'), gzipSync('an old copy'))

    compressUiAssets(root)

    app = fastify()
    await app.register(fastifyStatic, staticAssetOptions(root))
    await app.ready()
  })

  afterAll(async () => {
    await app.close()
    await rm(root, { recursive: true, force: true })
  })

  const exists = (name: string) => readFile(join(root, name)).then(() => true, () => false)

  describe('the build step', () => {
    it('writes a copy next to each text file, which unpacks to the same bytes', async () => {
      expect(gunzipSync(await readFile(join(root, 'main-ABCDEFGH.js.gz'))).toString()).toBe(script)
      expect(gunzipSync(await readFile(join(root, 'index.html.gz'))).toString()).toBe(page)
      expect(await exists('manifest.webmanifest.gz')).toBe(true)
    })

    it('writes no copy of a file that is not text, is tiny, or does not get smaller', async () => {
      expect('export {}'.length).toBeLessThan(MIN_SIZE)
      expect(await exists('logo.png.gz')).toBe(false)
      expect(await exists('noise.txt.gz')).toBe(false)
    })

    it('takes away a copy from an earlier build, which could be of an older file', async () => {
      expect(await exists('tiny.js.gz')).toBe(false)
    })

    it('writes the same copies when it runs again', async () => {
      const before = await readFile(join(root, 'main-ABCDEFGH.js.gz'))

      const result = compressUiAssets(root)

      expect(result.files).toBe(3)
      expect(result.after).toBeLessThan(result.before / 4)
      expect((await readFile(join(root, 'main-ABCDEFGH.js.gz'))).equals(before)).toBe(true)
    })
  })

  describe('the server', () => {
    it('sends the copy to a browser that takes gzip, as the kind of file it stands for', async () => {
      const res = await app.inject({
        method: 'GET',
        path: '/main-ABCDEFGH.js',
        headers: { 'accept-encoding': 'gzip, deflate, br' },
      })

      expect(res.statusCode).toBe(200)
      expect(res.headers['content-encoding']).toBe('gzip')
      expect(res.headers['content-type']).toContain('javascript')
      expect(res.headers.vary).toBe('accept-encoding')
      expect(Number(res.headers['content-length'])).toBeLessThan(script.length / 4)
      expect(gunzipSync(res.rawPayload).toString()).toBe(script)
    })

    it('keeps the long cache time of a hashed file when it sends the copy', async () => {
      // The handler is given the path of the copy (`main-ABCDEFGH.js.gz`), which does not look hashed by itself
      const res = await app.inject({
        method: 'GET',
        path: '/main-ABCDEFGH.js',
        headers: { 'accept-encoding': 'gzip' },
      })

      expect(res.headers['content-encoding']).toBe('gzip')
      expect(res.headers['cache-control']).toBe('public,max-age=31536000,immutable')
    })

    it('sends the file itself when the request does not take gzip', async () => {
      const res = await app.inject({ method: 'GET', path: '/main-ABCDEFGH.js' })

      expect(res.statusCode).toBe(200)
      expect(res.headers['content-encoding']).toBeUndefined()
      expect(res.body).toBe(script)
      expect(res.headers['cache-control']).toBe('public,max-age=31536000,immutable')
      // A cache between the browser and the server must not hand this answer to a browser that takes gzip
      expect(res.headers.vary).toBe('accept-encoding')
    })

    it('sends the file itself when there is no copy of it', async () => {
      const png = await app.inject({
        method: 'GET',
        path: '/logo.png',
        headers: { 'accept-encoding': 'gzip, br' },
      })
      const tiny = await app.inject({
        method: 'GET',
        path: '/tiny.js',
        headers: { 'accept-encoding': 'gzip, br' },
      })

      expect(png.statusCode).toBe(200)
      expect(png.headers['content-encoding']).toBeUndefined()
      expect(png.rawPayload.equals(image)).toBe(true)
      expect(tiny.headers['content-encoding']).toBeUndefined()
      expect(tiny.body).toBe('export {}')
    })

    it('sends the copy of index.html for the address of the ui itself, and does not let it be cached', async () => {
      const res = await app.inject({
        method: 'GET',
        path: '/',
        headers: { 'accept-encoding': 'gzip' },
      })

      expect(res.statusCode).toBe(200)
      expect(res.headers['content-encoding']).toBe('gzip')
      expect(res.headers['content-type']).toContain('text/html')
      expect(res.headers['cache-control']).toBe('no-cache')
      expect(gunzipSync(res.rawPayload).toString()).toBe(page)
    })

    it('still answers 404 for a file that is not there', async () => {
      const res = await app.inject({
        method: 'GET',
        path: '/missing-ABCDEFGH.js',
        headers: { 'accept-encoding': 'gzip' },
      })

      expect(res.statusCode).toBe(404)
    })
  })
})
