import type { FastifyReply } from 'fastify'

import { API_PREFIX } from './api.constants.js'
import { RE_HASHED_ASSET } from './regex.constants.js'

// The endings of the compressed copies that the static handler may send in place of a file
const RE_COMPRESSED_COPY = /\.(?:gz|br)$/

/**
 * How the files of the built UI are served. Shared with the tests, so they run with the real options.
 *
 * `preCompressed` sends the `.gz` copy of a file when there is one and the browser takes gzip, and the file
 * itself otherwise. The copies are written at build time by `scripts/compress-ui-assets.mjs`, so the server does
 * no compression work of its own (it often runs on a Raspberry Pi).
 * @param root - the folder to serve
 */
export function staticAssetOptions(root: string) {
  return {
    root,
    cacheControl: false,
    preCompressed: true,
    setHeaders: setStaticAssetCacheHeaders,
  }
}

export function setStaticAssetCacheHeaders(reply: unknown, path: string): void {
  const res = reply as FastifyReply
  // When a compressed copy is sent, this is the path of the copy (`main-4QLYMIXX.js.gz`). The cache rule is the
  // rule of the file it stands for, or a hashed file would lose its long cache time as soon as it is compressed
  path = path.replace(RE_COMPRESSED_COPY, '')
  // sendFile() also passes through this callback. Preserve the private,
  // non-cacheable policy set by the authenticated plugin-settings route;
  // otherwise a hash-looking plugin filename would become public and
  // immutable for a year after its asset session was revoked.
  if (res.request.url.startsWith(`${API_PREFIX}/plugins/settings-ui/`)) {
    res.header('Cache-Control', 'no-store, private')
  } else if (RE_HASHED_ASSET.test(path)) {
    res.header('Cache-Control', 'public,max-age=31536000,immutable')
  } else {
    res.header('Cache-Control', 'no-cache')
  }
}
