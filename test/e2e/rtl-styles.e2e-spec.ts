import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { checkComponentStyles, findFixedSides } from '../../scripts/check-rtl-styles.mjs'
import { RTL_STYLES, verifyRtlStyles } from '../../scripts/verify-rtl-styles.mjs'

/**
 * Hebrew is laid out from right to left. Two scripts keep that working when nobody who reads Hebrew looks:
 *
 * - `check-rtl-styles.mjs` (in `npm run lint`) warns when the styles of a component use a fixed left or right.
 * - `verify-rtl-styles.mjs` (after the build of the UI) checks that the mirrored copy of the global styles was
 *   written, and is mirrored.
 */
describe('a fixed left or right in the styles of a component', () => {
  function hints(source: string): string[] {
    return findFixedSides(source).map(found => found.hint)
  }

  it.each([
    ['margin-left: 8px;', 'use margin-inline-start'],
    ['padding-right: 1rem;', 'use padding-inline-end'],
    ['left: 0;', 'use inset-inline-start'],
    ['right: -6px;', 'use inset-inline-end'],
    ['border-left: 1px solid red;', 'use border-inline-start'],
    ['border-right-width: 2px;', 'use border-inline-end-width'],
    ['border-top-left-radius: 4px;', 'use border-start-start-radius'],
    ['border-bottom-right-radius: 4px;', 'use border-end-end-radius'],
    ['float: right;', 'use float: inline-end'],
    ['text-align: left;', 'use text-align: start'],
    ['text-align: right !important;', 'use text-align: end'],
  ])('warns about "%s"', (line, hint) => {
    expect(hints(`.box {\n  ${line}\n}`)).toEqual([hint])
  })

  it('warns about a short form whose right and left values differ', () => {
    expect(hints('.box { padding: 10px 45px 10px 10px; }')).toHaveLength(1)
    expect(hints('.box { margin: 0 calc(1px + 2px) 0 0; }')).toHaveLength(1)
    expect(hints('.box { border-radius: 4px 0 0 4px; }')).toHaveLength(1)
    expect(hints('.box { border-radius: 4px 0; }')).toHaveLength(1)
  })

  it('says which line it is', () => {
    const [found] = findFixedSides('.box {\n  color: red;\n  margin-left: 8px;\n}')

    expect(found.line).toBe(3)
    expect(found.text).toBe('margin-left: 8px;')
  })

  it('finds a line with windows line endings', () => {
    expect(findFixedSides('.box {\r\n  margin-left: 8px;\r\n}')).toHaveLength(1)
  })

  it.each([
    'margin-inline-start: 8px;',
    'inset-inline-end: 0;',
    'text-align: start;',
    'text-align: center;',
    'float: inline-end;',
    // The same on both sides, so the same on a mirrored page
    'padding: 10px 45px;',
    'padding: 10px 45px 10px 45px;',
    'margin: 0 auto;',
    'border-radius: 0 0 20px 20px;',
    'border-radius: 4px;',
    // Not a side of the box
    'transition: left 0.3s;',
    'background: linear-gradient(to right, red, blue);',
  ])('accepts "%s"', (line) => {
    expect(hints(`.box {\n  ${line}\n}`)).toEqual([])
  })

  it('accepts a line that says why it is the same in every language', () => {
    expect(hints('.box { left: 50%; } // rtl-ok: centred')).toEqual([])
    expect(hints('.box {\n  // rtl-ok: part of a drawing\n  margin-left: -2px;\n}')).toEqual([])
  })

  it('does not accept the mark without a reason', () => {
    expect(hints('.box { left: 50%; } // rtl-ok:')).toHaveLength(1)
  })

  it('does not read comments', () => {
    expect(hints('// margin-left: 8px;\n/* float: left; */\n/*\n  right: 0;\n*/')).toEqual([])
  })

  describe('across the files of a folder', () => {
    let root: string

    beforeAll(async () => {
      root = await mkdtemp(join(tmpdir(), 'hb-ui-rtl-check-'))
      await mkdir(join(root, 'modules/status'), { recursive: true })
      await writeFile(join(root, 'modules/status/status.component.scss'), '.a {\n  margin-right: 4px;\n}\n')
      await writeFile(join(root, 'modules/status/good.component.scss'), '.a {\n  margin-inline-end: 4px;\n}\n')
      // Not a style file: a template may use the word freely
      await writeFile(join(root, 'modules/status/status.component.html'), '<div style="margin-left: 4px"></div>')
    })

    afterAll(async () => {
      await rm(root, { recursive: true, force: true })
    })

    it('names the file and the line of each one', () => {
      const found = checkComponentStyles(root)

      expect(found).toHaveLength(1)
      expect(found[0].file).toBe(join(root, 'modules/status/status.component.scss'))
      expect(found[0].line).toBe(2)
    })
  })
})

describe('the right-to-left copy of the global styles in a built UI', () => {
  let root: string

  // What the build writes, much shortened
  const ltr = '.ms-auto{margin-left:auto!important}.float-start{float:left!important}.text-start{text-align:left!important}'
  const rtl = '.ms-auto{margin-right:auto!important}.float-start{float:right!important}.text-start{text-align:right!important}'

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'hb-ui-rtl-build-'))
    await writeFile(join(root, 'styles-ABCDEFGH.css'), ltr)
    await writeFile(join(root, RTL_STYLES), rtl)

    return async () => {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('accepts a main file that is left to right and a copy that is mirrored', () => {
    expect(verifyRtlStyles(root)).toEqual([])
  })

  it('fails when the copy was not written', async () => {
    await rm(join(root, RTL_STYLES))

    expect(verifyRtlStyles(root)).toEqual([
      expect.stringContaining('styles.rtl.css is missing'),
    ])
  })

  it('fails when the copy is not mirrored', async () => {
    // ⚠️ What happens when the build stops reading ui/postcss.config.json: it still succeeds, and the "copy" is
    // the main styles again. A Hebrew page then has its text from the right and everything else from the left
    await writeFile(join(root, RTL_STYLES), ltr)

    const problems = verifyRtlStyles(root)

    expect(problems).toHaveLength(3)
    expect(problems[0]).toContain('The copy is not mirrored')
  })

  it('fails when the main styles are mirrored', async () => {
    // The other way round would break every language but Hebrew
    await writeFile(join(root, 'styles-ABCDEFGH.css'), rtl)

    expect(verifyRtlStyles(root)[0]).toContain('The main styles must stay left to right')
  })

  it('fails when there are no main styles at all', async () => {
    await rm(join(root, 'styles-ABCDEFGH.css'))

    expect(verifyRtlStyles(root)).toEqual([
      expect.stringContaining('no main style file'),
    ])
  })
})
