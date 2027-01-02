/**
 * Checks the server code and its tests with `strictNullChecks` on, and fails
 * on an error in any file outside the folders listed in `NOT_YET_STRICT`.
 *
 * The server is compiled with `strict: false`. With `strictNullChecks` on the
 * compiler reported 621 errors, too many to fix in one change. TypeScript can
 * only turn the option on for a whole program, not for a folder, so this runs
 * the whole program with it on and sorts the errors by path:
 *
 * - an error in a listed folder is counted, and does not fail the run;
 * - an error anywhere else fails the run. That covers every folder that was
 *   fixed, and every new file.
 *
 * To finish a folder: fix its errors, then take it off the list. When the list
 * is empty, set `strictNullChecks` in `tsconfig.json` and delete this script.
 *
 * Runs as part of `npm run typecheck:server`.
 */

import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

/** Paths from the repo root. A folder ends in `/`. */
const NOT_YET_STRICT = [
  'src/bin/',
  'src/core/',
  'src/main.ts',
  'src/modules/accessories/',
  'src/modules/backup/',
  'src/modules/child-bridges/',
  'src/modules/config-editor/',
  'src/modules/custom-plugins/',
  'src/modules/kiosk/',
  'src/modules/log/',
  'src/modules/platform-tools/',
  'src/modules/plugins/',
  'src/modules/server/',
  'src/modules/status/',
  'src/modules/update-all/',
  'test/',
]

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tsc = resolve(root, 'node_modules/typescript/bin/tsc')

const result = spawnSync(
  process.execPath,
  [
    tsc,
    '-p',
    'tsconfig.typecheck.json',
    '--strictNullChecks',
    '--pretty',
    'false',
  ],
  { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
)

if (result.error) {
  console.error(`[strict-null] could not run the compiler: ${result.error.message}`)
  process.exit(1)
}

// One error is a `path(line,col): error TSxxxx: text` line, then indented
// lines with more detail. An error with no path is about the options.
const errorStart = /^(.+?)\(\d+,\d+\): error TS\d+: /
const failures = []
const pending = new Map()
let current = null

for (const line of `${result.stdout}${result.stderr}`.split('\n')) {
  const match = errorStart.exec(line)
  if (match) {
    const path = match[1].replaceAll('\\', '/')
    const listed = NOT_YET_STRICT.find(entry => path === entry || (entry.endsWith('/') && path.startsWith(entry)))
    if (listed) {
      pending.set(listed, (pending.get(listed) ?? 0) + 1)
      current = null
    } else {
      current = [line]
      failures.push(current)
    }
  } else if (/^error TS\d+: /.test(line)) {
    current = [line]
    failures.push(current)
  } else if (current && line.startsWith(' ')) {
    current.push(line)
  }
}

if (result.status !== 0 && failures.length === 0 && pending.size === 0) {
  console.error('[strict-null] the compiler failed with no error that this script can read:')
  console.error(`${result.stdout}${result.stderr}`)
  process.exit(1)
}

const finished = NOT_YET_STRICT.filter(entry => !pending.has(entry))
if (finished.length > 0) {
  console.error('[strict-null] these have no error left. Take them off NOT_YET_STRICT in scripts/typecheck-strict-null.mjs:')
  for (const entry of finished) {
    console.error(`  ${entry}`)
  }
}

if (failures.length > 0) {
  console.error(`[strict-null] ${failures.length} error(s) in code that must pass with strictNullChecks on:`)
  for (const failure of failures) {
    console.error(failure.join('\n'))
  }
}

if (failures.length > 0 || finished.length > 0) {
  process.exit(1)
}

let left = 0
for (const count of pending.values()) {
  left += count
}
console.log(`[strict-null] ok. ${left} error(s) left in ${pending.size} listed folder(s) that are not strict yet.`)
