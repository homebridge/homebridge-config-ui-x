import type { ITerminalOptions, Terminal } from '@xterm/xterm'

import { TestBed } from '@angular/core/testing'
import { afterEach, describe, expect, it } from 'vitest'

import { TERMINAL_FACTORY } from '@/app/core/utilities/terminal.factory'

/**
 * Every terminal in the app is built by this factory, so what every terminal
 * needs is loaded here. These specs build real xterm terminals, on the canvas
 * the test setup stubs, and read the addons through what the terminal does.
 */
describe('TERMINAL_FACTORY', () => {
  const built: Terminal[] = []

  function create(options: ITerminalOptions = {}): Terminal {
    const terminal = TestBed.inject(TERMINAL_FACTORY).createTerminal(options)
    built.push(terminal)
    return terminal
  }

  afterEach(() => {
    for (const terminal of built.splice(0)) {
      terminal.dispose()
    }
  })

  it('opts every terminal into the proposed API the emoji widths need, whatever the caller passes', () => {
    // The log and terminal services default to no options at all, and the emoji width addon throws without it.
    const terminal = create({})

    expect(terminal.options.allowProposedApi).toBe(true)
  })

  it('measures characters by current Unicode widths and whole grapheme clusters', () => {
    expect(create().unicode.activeVersion).toBe('15-graphemes')
  })

  it('gives an emoji two cells', async () => {
    const terminal = create()

    await new Promise<void>(resolve => terminal.write('\u{1F600}X', resolve))

    // The X lands after both of the emoji's cells, where xterm's own tables give the emoji one.
    expect(terminal.buffer.active.cursorX).toBe(3)
  })
})
