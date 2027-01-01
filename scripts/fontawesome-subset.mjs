/**
 * Subsets the Font Awesome web fonts down to only the icons referenced in the
 * UI source, then overwrites the fonts inside the installed
 * `@fortawesome/fontawesome-free` package so the Angular build bundles the
 * smaller files.
 *
 * Nothing in the Font Awesome SCSS or in any template/component is changed, so
 * the icon CSS, the v4 shim layer and dynamically-applied icon classes all keep
 * working — only the font binaries shrink.
 *
 * Runs automatically via the `prebuild` script in `ui/package.json`.
 * fontawesome-subset reads its source glyphs from the package's own webfonts
 * folder, which is also where the subset is written. So the first run keeps a
 * copy of the full fonts in `webfonts/.full/` and every run restores them
 * before subsetting; otherwise an icon added after the first local build could
 * never be included again. A fresh `npm install` clears the copy with the rest
 * of the package.
 */

import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const uiSrc = resolve(__dirname, '../ui/src')
const uiRequire = createRequire(resolve(__dirname, '../ui/package.json'))

// pathToFileURL: dynamic import() rejects bare Windows paths (e.g. `D:\...`).
const { fontawesomeSubset } = await import(
  pathToFileURL(uiRequire.resolve('fontawesome-subset')).href,
)
const faWebfontsDir = resolve(
  dirname(uiRequire.resolve('@fortawesome/fontawesome-free/package.json')),
  'webfonts',
)

// Font Awesome utility / sizing / animation / layout classes — not glyphs.
const NON_GLYPH = new Set([
  'fw',
  'sm',
  'xs',
  'lg',
  'xl',
  '2xs',
  '2xl',
  '1x',
  '2x',
  '3x',
  '4x',
  '5x',
  '6x',
  '7x',
  '8x',
  '9x',
  '10x',
  'spin',
  'pulse',
  'spin-pulse',
  'spin-reverse',
  'beat',
  'fade',
  'beat-fade',
  'bounce',
  'shake',
  'flip',
  'border',
  'pull-left',
  'pull-right',
  'inverse',
  'stack',
  'stack-1x',
  'stack-2x',
  'li',
  'rotate-90',
  'rotate-180',
  'rotate-270',
  'rotate-by',
  'flip-horizontal',
  'flip-vertical',
  'flip-both',
  'sr-only',
  'sr-only-focusable',
  'solid',
  'regular',
  'brands',
  'classic',
  'sharp',
  'blank',
  // Our own: two icons (custom-icons.scss) and two animations
  'hap',
  'matter',
  'spin-slow',
  'beat-scale-lg',
])

async function collectIconNames(dir, found) {
  for (const entry of await readdir(dir)) {
    const full = resolve(dir, entry)
    if ((await stat(full)).isDirectory()) {
      await collectIconNames(full, found)
      continue
    }
    if (!/\.(?:html|ts)$/.test(entry)) {
      continue
    }
    const content = await readFile(full, 'utf8')
    for (const match of content.matchAll(/\bfa-([a-z0-9]+(?:-[a-z0-9]+)*)/g)) {
      const name = match[1]
      if (!NON_GLYPH.has(name)) {
        found.add(name)
      }
    }
  }
}

function fileSize(path) {
  try {
    return statSync(path).size
  } catch {
    return 0
  }
}

const icons = new Set()
await collectIconNames(uiSrc, icons)
const names = [...icons].sort()

const fonts = ['fa-solid-900.woff2', 'fa-regular-400.woff2', 'fa-brands-400.woff2']

// Subset from the full fonts every time, not from the previous run's subset
// The full solid font is over 100 KiB; a smaller one is a previous run's subset and must never become the copy
const FULL_SOLID_MIN_BYTES = 50 * 1024
const fullDir = resolve(faWebfontsDir, '.full')
const fullCopyIsSubset = existsSync(fullDir) && fileSize(resolve(fullDir, 'fa-solid-900.woff2')) < FULL_SOLID_MIN_BYTES
if (!existsSync(fullDir) || fullCopyIsSubset) {
  if (fileSize(resolve(faWebfontsDir, 'fa-solid-900.woff2')) < FULL_SOLID_MIN_BYTES) {
    console.error('[fa-subset] the installed Font Awesome fonts are already subset and no full copy exists; reinstall @fortawesome/fontawesome-free (npm install --prefix ui --force) and build again')
    process.exit(1)
  }
  mkdirSync(fullDir, { recursive: true })
  for (const f of fonts) {
    copyFileSync(resolve(faWebfontsDir, f), resolve(fullDir, f))
  }
}
for (const f of fonts) {
  copyFileSync(resolve(fullDir, f), resolve(faWebfontsDir, f))
}

const before = Object.fromEntries(
  fonts.map(f => [
    f,
    fileSize(resolve(faWebfontsDir, f)),
  ]),
)

// Ask for each icon in every free style that has it, whichever one the UI uses,
// so no glyph can be missing. A name that Font Awesome does not know goes to
// solid, where fontawesome-subset lists it in a warning: that icon shows nothing.
const metadata = JSON.parse(await readFile(resolve(faWebfontsDir, '../metadata/icon-families.json'), 'utf8'))
const stylesByName = new Map()
for (const [name, icon] of Object.entries(metadata)) {
  const styles = icon.familyStylesByLicense.free.map(x => x.style)
  for (const known of [
    name,
    ...(icon.aliases?.names ?? []),
  ]) {
    stylesByName.set(known, styles)
  }
}
const namesIn = style => names.filter(name => (stylesByName.get(name) ?? ['solid']).includes(style))

await fontawesomeSubset(
  {
    solid: namesIn('solid'),
    regular: namesIn('regular'),
    brands: namesIn('brands'),
  },
  faWebfontsDir,
)

const kib = n => `${(n / 1024).toFixed(1)} KiB`
console.log(`[fa-subset] ${names.length} icon names referenced in ui/src`)
for (const f of fonts) {
  const b = before[f]
  const a = fileSize(resolve(faWebfontsDir, f))
  console.log(`[fa-subset] ${f}: ${kib(b)} -> ${kib(a)}`)
}
