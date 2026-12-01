import type { ITerminalOptions, Terminal } from '@xterm/xterm'

import { TestBed } from '@angular/core/testing'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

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

  /**
   * The views pass screen reader mode, as the settings do. Ctrl+C is the
   * browser's copy on Windows and Linux, and the shell's interrupt in a shell.
   */
  describe('a selection', () => {
    let host: HTMLElement

    beforeEach(() => {
      host = document.createElement('div')
      document.body.append(host)
    })

    afterEach(() => {
      host.remove()
    })

    async function openWithSelection(options: ITerminalOptions): Promise<Terminal> {
      const terminal = create({ screenReaderMode: true, ...options })
      terminal.open(host)
      await new Promise<void>(resolve => terminal.write('npm ERR! code E404', resolve))
      terminal.select(0, 0, 8)
      return terminal
    }

    function pressCtrlC(terminal: Terminal): KeyboardEvent {
      const event = new KeyboardEvent('keydown', {
        key: 'c',
        keyCode: 67,
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      })
      terminal.textarea!.dispatchEvent(event)
      return event
    }

    it('is staged in the textarea, ready for the browser to copy', async () => {
      const terminal = await openWithSelection({ disableStdin: true })

      expect(terminal.textarea!.value).toBe('npm ERR!')
    })

    it('copies on Ctrl+C in a read-only terminal, which leaves the key to the browser', async () => {
      const terminal = await openWithSelection({ disableStdin: true })

      expect(pressCtrlC(terminal).defaultPrevented).toBe(false)
    })

    it('does not stop Ctrl+C interrupting the shell in an interactive terminal', async () => {
      const terminal = await openWithSelection({})
      const sent: string[] = []
      terminal.onData(data => sent.push(data))

      expect(pressCtrlC(terminal).defaultPrevented).toBe(true)
      expect(sent).toEqual(['\u0003'])
    })
  })
})
