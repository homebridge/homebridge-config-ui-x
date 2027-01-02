/**
 * Warns when the styles of a component use a fixed left or right.
 *
 * Hebrew is laid out from right to left. The global styles (`ui/src/scss`, with all of Bootstrap) need no care
 * for that: the build writes a second copy of them with every left and right swapped (see
 * `ui/rtl-styles.postcss.cjs`). The styles of a component (`ui/src/app/**\/*.scss`) are different. Angular puts
 * them into the page itself, so there is one copy for all languages, and it has to be right for both directions.
 *
 * So a component says "start" and "end" in place of left and right. The browser then picks the side:
 *
 *   margin-left: 8px    ->  margin-inline-start: 8px
 *   right: 0            ->  inset-inline-end: 0
 *   text-align: left    ->  text-align: start
 *   padding: 0 8px 0 4px  ->  padding-block: 0; padding-inline: 4px 8px
 *
 * A left-to-right page looks exactly the same with these.
 *
 * Some things really are on one side in every language: a drawing made of borders, or a value that is centred
 * with `left: 50%`. Say so with a comment that starts `rtl-ok:` and gives the reason, at the end of that line or
 * on the line above it:
 *
 *   left: 50%; // rtl-ok: centred, the same from both sides
 *
 * This reads each line by itself. It does not see a left or right that is built from a variable or a mixin, or
 * one inside `transform` or `background-position`. Look at the page in Hebrew as well.
 *
 * Runs as part of `npm run lint`.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))

const ALLOW = /rtl-ok:\s*\S/

// A property that names a side, and what to write in its place
const SIDED = [
  [
    /^(margin|padding)-(left|right)$/,
    (_, box, side) => `${box}-inline-${edge(side)}`,
  ],
  [
    /^(left|right)$/,
    (_, side) => `inset-inline-${edge(side)}`,
  ],
  [
    /^border-(left|right)(-\w+)?$/,
    (_, side, part = '') => `border-inline-${edge(side)}${part}`,
  ],
  [
    /^border-(top|bottom)-(left|right)-radius$/,
    (_, block, side) => `border-${block === 'top'
      ? 'start'
      : 'end'}-${edge(side)}-radius`,
  ],
  [
    /^scroll-(margin|padding)-(left|right)$/,
    (_, box, side) => `scroll-${box}-inline-${edge(side)}`,
  ],
]

// A property whose value can name a side
const SIDE_VALUES = {
  'float': side => `inline-${edge(side)}`,
  'clear': side => `inline-${edge(side)}`,
  'text-align': side => edge(side),
}

// A short form with one value for each side: top, right, bottom, left
const FOUR_SIDES = new Set([
  'margin',
  'padding',
  'inset',
  'border-width',
  'border-style',
  'border-color',
  'scroll-margin',
  'scroll-padding',
])

function edge(side) {
  return side === 'left'
    ? 'start'
    : 'end'
}

/** Splits a value at the spaces that are not inside brackets: `0 calc(1px + 2px)` is two values. */
function parts(value) {
  const out = []
  let depth = 0
  let current = ''
  for (const char of value) {
    if (char === '(') {
      depth += 1
    } else if (char === ')') {
      depth -= 1
    }
    if (/\s/.test(char) && depth === 0) {
      if (current) {
        out.push(current)
      }
      current = ''
    } else {
      current += char
    }
  }
  if (current) {
    out.push(current)
  }
  return out
}

/**
 * What is wrong with one declaration, as a hint for the fix, or nothing.
 * @param {string} property
 * @param {string} value
 * @returns {string | undefined} the hint
 */
function hintFor(property, value) {
  for (const [pattern, replacement] of SIDED) {
    if (pattern.test(property)) {
      return `use ${property.replace(pattern, replacement)}`
    }
  }

  const plain = value.replace(/\s*!important\s*$/, '').trim()

  if (property in SIDE_VALUES && /^(?:left|right)$/.test(plain)) {
    return `use ${property}: ${SIDE_VALUES[property](plain)}`
  }

  const values = parts(plain)

  // top, right, bottom, left: the same on a mirrored page only if right and left are equal
  if (FOUR_SIDES.has(property) && values.length === 4 && values[1] !== values[3]) {
    return 'the right and left values differ: give the sides by name with the -block and -inline forms (for example padding-block and padding-inline)'
  }

  // Corners: top-left, top-right, bottom-right, bottom-left. A part after a slash is the second radius
  if (property === 'border-radius') {
    for (const half of plain.split('/')) {
      const [topLeft, topRight = topLeft, bottomRight = topLeft, bottomLeft = topRight] = parts(half.trim())
      if (topLeft !== topRight || bottomRight !== bottomLeft) {
        return 'the left and right corners differ: use border-start-start-radius, border-start-end-radius, border-end-end-radius and border-end-start-radius'
      }
    }
  }

  return undefined
}

/**
 * Finds the lines of a style file that use a fixed left or right.
 * @param {string} source - the text of an scss file
 * @returns {{ line: number, text: string, hint: string }[]} one entry for each line to change
 */
export function findFixedSides(source) {
  const found = []
  const lines = source.split(/\r?\n/)
  let inComment = false

  lines.forEach((raw, index) => {
    let text = raw

    // Leave out what is inside a block comment
    if (inComment) {
      const end = text.indexOf('*/')
      if (end === -1) {
        return
      }
      text = text.slice(end + 2)
      inComment = false
    }
    text = text.replace(/\/\*.*?\*\//g, '')
    const start = text.indexOf('/*')
    if (start !== -1) {
      text = text.slice(0, start)
      inComment = true
    }

    // A line comment, but not the two slashes of a web address
    const code = text.replace(/(^|[^:])\/\/.*$/, '$1')

    const allowed = ALLOW.test(raw) || (index > 0 && /^\s*\/\/.*rtl-ok:\s*\S/.test(lines[index - 1]))
    if (allowed) {
      return
    }

    for (const declaration of code.split(/[;{}]/)) {
      const match = declaration.match(/^\s*([a-z-]+)\s*:\s*(\S.*)$/)
      if (!match) {
        continue
      }
      const hint = hintFor(match[1], match[2])
      if (hint) {
        found.push({
          line: index + 1,
          text: raw.trim(),
          hint,
        })
      }
    }
  })

  return found
}

/**
 * Checks every style file of the components under a folder.
 * @param {string} root - the folder to search
 * @returns {{ file: string, line: number, text: string, hint: string }[]} all lines to change
 */
export function checkComponentStyles(root) {
  const found = []
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.scss')) {
      continue
    }
    const file = join(entry.parentPath, entry.name)
    for (const problem of findFixedSides(readFileSync(file, 'utf8'))) {
      found.push({ file, ...problem })
    }
  }
  return found.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
}

// Run as a script, not when a test imports it
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(__dirname, '../ui/src/app')
  const found = checkComponentStyles(root)
  if (found.length) {
    console.error('[rtl] These styles use a fixed left or right, so they are on the wrong side in a right-to-left language (Hebrew):\n')
    for (const { file, line, text, hint } of found) {
      console.error(`  ${relative(process.cwd(), file)}:${line}  ${text}\n      ${hint}`)
    }
    console.error('\n[rtl] Use the "start" and "end" form. If a line really is the same in every language, end it with a comment')
    console.error('[rtl] that says why:  // rtl-ok: <reason>   (more at the top of scripts/check-rtl-styles.mjs)')
    process.exit(1)
  }
}
