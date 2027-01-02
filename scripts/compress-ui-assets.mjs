/**
 * Writes a gzip copy (`<name>.gz`) next to each text file of the built UI in `public/`.
 *
 * The UI mostly runs on small machines like a Raspberry Pi, and is often opened over wifi or from outside the
 * home. Its files are text (JavaScript, CSS, JSON) that gzip makes about four times smaller. The server does not
 * compress on the fly, which would cost the Pi work on every request. It sends the copy made here when the
 * browser says it takes gzip (`preCompressed` in `src/main.ts`), and the plain file otherwise.
 *
 * A copy is only kept when it saves enough to be worth its place in the npm package: the file has to be text, not
 * tiny, and the copy at least a tenth smaller. Images and `woff2` fonts are compressed already and are left alone.
 *
 * `ng build` empties `public/` first, so there is never a copy left over from an older build.
 *
 * Runs automatically via the `postbuild:ui` script.
 */

import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, relative, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { constants, gzipSync } from 'node:zlib'

const __dirname = dirname(fileURLToPath(import.meta.url))

// The kinds of file that are text, so that gzip makes them much smaller
export const TEXT_EXTENSIONS = new Set([
  '.css',
  '.html',
  '.js',
  '.json',
  '.map',
  '.mjs',
  '.svg',
  '.txt',
  '.webmanifest',
  '.xml',
])

// A file smaller than this fits in one network packet either way
export const MIN_SIZE = 1024

// Keep a copy only when it is at most this share of the size of the file
export const MAX_RATIO = 0.9

/**
 * Every file under a folder, as full paths.
 * @param {string} dir
 * @returns {string[]} the files, in a fixed order
 */
function filesUnder(dir) {
  const files = []
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...filesUnder(path))
    } else if (entry.isFile()) {
      files.push(path)
    }
  }
  return files
}

/**
 * Write the gzip copies for one folder.
 * @param {string} root - the folder of the built UI
 * @returns {{ files: number, before: number, after: number }} how many copies were written, and the size in bytes
 * of those files before and after
 */
export function compressUiAssets(root) {
  const all = filesUnder(root)

  // A copy from an earlier run could be of a file that has since changed: start clean
  for (const path of all.filter(path => path.endsWith('.gz'))) {
    rmSync(path)
  }

  const result = { files: 0, before: 0, after: 0 }
  for (const path of all) {
    if (path.endsWith('.gz') || !TEXT_EXTENSIONS.has(extname(path).toLowerCase()) || statSync(path).size < MIN_SIZE) {
      continue
    }
    const plain = readFileSync(path)
    const packed = gzipSync(plain, { level: constants.Z_BEST_COMPRESSION })
    if (packed.length > plain.length * MAX_RATIO) {
      continue
    }
    writeFileSync(`${path}.gz`, packed)
    result.files += 1
    result.before += plain.length
    result.after += packed.length
  }
  return result
}

// Run as a script, not when a test imports it
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(__dirname, '../public')
  if (!existsSync(join(root, 'index.html'))) {
    console.error(`[compress] ${relative(process.cwd(), root)}/index.html is missing — build the UI first.`)
    process.exit(1)
  }

  const { files, before, after } = compressUiAssets(root)
  if (!files) {
    console.error('[compress] No file of the built UI was compressed — the build output is not what this script expects.')
    process.exit(1)
  }
  const mb = bytes => (bytes / 1024 / 1024).toFixed(2)
  console.log(`[compress] ${files} gzip copies written: ${mb(before)} MB of text is ${mb(after)} MB compressed.`)
}
