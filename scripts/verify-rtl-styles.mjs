/**
 * Verifies that the build wrote the right-to-left copy of the global styles, and that it really is mirrored.
 *
 * A right-to-left page (Hebrew) uses `styles.rtl.css` in place of the main `styles-<hash>.css`: the same rules
 * with every left and right swapped. The swap is done inside the Angular build by `ui/rtl-styles.postcss.cjs`,
 * through the `ui/postcss.config.json` file. Angular calls its support for that file experimental, and it is
 * applied without a word. If an update of Angular stops reading it, or the second style entry in
 * `ui/angular.json` is lost, the build still succeeds. The copy is then missing, or is a plain copy of the main
 * styles, and only somebody who reads Hebrew would see it.
 *
 * So this looks at a few rules of Bootstrap that are certain to be there, in both files: each must be on the
 * left in the main styles and on the right in the copy.
 *
 * Runs automatically via the `postbuild:ui` script.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))

export const RTL_STYLES = 'styles.rtl.css'

// The main styles as the build names them: `styles-<hash>.css`, or `styles.css` without hashing
const RE_MAIN_STYLES = /^styles(?:-[\w-]+)?\.css$/

// A rule, and what it says in a left-to-right and in a right-to-left page
const PROBES = [
  ['.ms-auto', 'margin-left:auto', 'margin-right:auto'],
  ['.float-start', 'float:left', 'float:right'],
  ['.text-start', 'text-align:left', 'text-align:right'],
]

function ruleSays(css, selector, declaration) {
  // The build writes the styles minified, and may add !important
  const compact = css.replace(/\s+/g, '')
  return compact.includes(`${selector}{${declaration}`)
}

/**
 * Checks the two copies of the global styles in a built UI.
 * @param {string} root - the folder of the built UI
 * @returns {string[]} what is wrong, one line each; empty when all is well
 */
export function verifyRtlStyles(root) {
  const main = existsSync(root)
    ? readdirSync(root).find(name => RE_MAIN_STYLES.test(name))
    : undefined
  if (!main) {
    return [`no main style file (styles-<hash>.css) in ${root}`]
  }

  const rtlPath = join(root, RTL_STYLES)
  if (!existsSync(rtlPath)) {
    return [`${RTL_STYLES} is missing: the second entry under "styles" in ui/angular.json was not built`]
  }

  const mainCss = readFileSync(join(root, main), 'utf8')
  const rtlCss = readFileSync(rtlPath, 'utf8')
  const problems = []

  for (const [selector, ltr, rtl] of PROBES) {
    if (!ruleSays(mainCss, selector, ltr)) {
      problems.push(`${main}: "${selector}" should say "${ltr}". The main styles must stay left to right`)
    }
    if (!ruleSays(rtlCss, selector, rtl)) {
      problems.push(`${RTL_STYLES}: "${selector}" should say "${rtl}". The copy is not mirrored: was ui/postcss.config.json read?`)
    }
  }

  return problems
}

// Run as a script, not when a test imports it
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(__dirname, '../public')
  const problems = verifyRtlStyles(root)
  if (problems.length) {
    console.error(`[rtl] The right-to-left styles in ${relative(process.cwd(), root)} are not right, so a Hebrew page would be broken:`)
    for (const problem of problems) {
      console.error(`  ${problem}`)
    }
    process.exit(1)
  }
  console.log(`[rtl] ${RTL_STYLES} is there and mirrored.`)
}
