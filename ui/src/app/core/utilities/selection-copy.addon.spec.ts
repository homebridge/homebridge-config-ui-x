import type { Terminal } from '@xterm/xterm'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SelectionCopyAddon } from '@/app/core/utilities/selection-copy.addon'

/** The parts of a key event the addon reads. */
interface Key {
  key: string
  keyCode: number
  ctrlKey?: boolean
  isComposing?: boolean
  metaKey?: boolean
}

/** Copy, as each platform and layout reports it: C is code 67 on any layout. */
const COPY_KEYS: Array<[string, Key]> = [
  [
    'Ctrl+C',
    { key: 'c', keyCode: 67, ctrlKey: true },
  ],
  [
    'Cmd+C',
    { key: 'c', keyCode: 67, metaKey: true },
  ],
  [
    'Cmd+C on a Cyrillic layout',
    { key: '\u0441', keyCode: 67, metaKey: true },
  ],
]

/**
 * Safari copies only a real selection on the page, and xterm's selection is
 * drawn, so the addon stages the selected text in xterm's hidden textarea. That
 * textarea is also where typing, an input method's composition and a screen
 * reader's echo go, so what the addon writes there, and when, is most of what it
 * promises.
 *
 * The terminal is a plain object with only what the addon reads. `select()`
 * changes its selection and fires a selection change, as xterm does, and
 * `dropSelection()` clears it silently, as a scrollback trim does. A left click
 * on it clears the selection, as xterm's own click does.
 */
describe('SelectionCopyAddon', () => {
  let element: HTMLElement
  let screen: HTMLElement
  let textarea: HTMLTextAreaElement
  let selection: string
  let options: { disableStdin: boolean }
  let selectionChanged: Set<() => void>
  let writeParsed: Set<() => void>
  let keyHandler: (event: KeyboardEvent) => boolean
  let addon: SelectionCopyAddon

  function subscribe(listeners: Set<() => void>, listener: () => void) {
    listeners.add(listener)
    return {
      dispose: () => listeners.delete(listener),
    }
  }

  function select(text: string): void {
    selection = text
    for (const listener of selectionChanged) {
      listener()
    }
  }

  function dropSelection(): void {
    selection = ''
  }

  function parsed(): void {
    for (const listener of writeParsed) {
      listener()
    }
  }

  /** Ask the key handler about a key, the way xterm does before it handles the key itself. */
  function press(init: Key, type = 'keydown'): boolean {
    return keyHandler(new KeyboardEvent(type, init))
  }

  function mouseDown(target: Element, button: number, clientX = 0, clientY = 0): void {
    target.dispatchEvent(new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
      button,
      clientX,
      clientY,
    }))
  }

  /** Whether the textarea's whole value is selected, the page selection Safari copies. */
  function wholeValueSelected(): boolean {
    return textarea.selectionStart === 0 && textarea.selectionEnd === textarea.value.length && textarea.value.length > 0
  }

  beforeEach(() => {
    element = document.createElement('div')
    screen = document.createElement('div')
    screen.className = 'xterm-screen'
    textarea = document.createElement('textarea')
    textarea.className = 'xterm-helper-textarea'
    screen.append(textarea)
    element.append(screen)
    document.body.append(element)
    element.addEventListener('mousedown', (event) => {
      if (event.button === 0 && selection) {
        select('')
      }
    })

    selection = ''
    options = { disableStdin: true }
    selectionChanged = new Set()
    writeParsed = new Set()
    addon = new SelectionCopyAddon()
    addon.activate({
      element,
      textarea,
      options,
      hasSelection: () => selection !== '',
      getSelection: () => selection,
      onSelectionChange: (listener: () => void) => subscribe(selectionChanged, listener),
      onWriteParsed: (listener: () => void) => subscribe(writeParsed, listener),
      attachCustomKeyEventHandler: (handler: (event: KeyboardEvent) => boolean) => {
        keyHandler = handler
      },
    } as unknown as Terminal)
  })

  afterEach(() => {
    addon.dispose()
    element.remove()
  })

  describe.each([
    ['a read-only terminal', true],
    ['an interactive terminal', false],
  ])('on %s', (_name, readOnly) => {
    beforeEach(() => {
      options.disableStdin = readOnly
    })

    describe('staging the selection', () => {
      it('puts the selection in the textarea without selecting it there or taking focus', () => {
        select('npm ERR! code E404')

        expect(textarea.value).toBe('npm ERR! code E404')
        // Selecting text in a textarea without focus moves focus to it in Chrome and Firefox, which jsdom does not model.
        expect(wholeValueSelected()).toBe(false)
        expect(document.activeElement).not.toBe(textarea)
      })

      it('selects it there while the textarea has focus, which is the selection Safari copies', () => {
        textarea.focus()

        select('npm ERR! code E404')

        expect(wholeValueSelected()).toBe(true)
      })

      it('stages it again when the textarea gains focus', () => {
        select('npm ERR! code E404')

        textarea.focus()

        expect(textarea.value).toBe('npm ERR! code E404')
        expect(wholeValueSelected()).toBe(true)
      })
    })

    /**
     * ⚠️ A stale stage copies text that is not selected. Each way the
     * selection can end has to take the staged text back.
     */
    describe('taking the staged text back', () => {
      it('empties the textarea once nothing is selected', () => {
        select('npm ERR! code E404')

        select('')

        expect(textarea.value).toBe('')
      })

      it('empties it after a left click, which clears the selection', () => {
        select('npm ERR! code E404')

        mouseDown(screen, 0)

        expect(textarea.value).toBe('')
      })

      it('empties it when old lines drop off the scrollback, which clears the selection without a selection change', () => {
        select('npm ERR! code E404')
        dropSelection()

        parsed()

        expect(textarea.value).toBe('')
      })

      it('keeps it through new output while the selection lasts', () => {
        select('npm ERR! code E404')

        parsed()

        expect(textarea.value).toBe('npm ERR! code E404')
      })

      it('leaves text it did not put there, like the characters a screen reader echoes', () => {
        // In screen reader mode xterm leaves typed characters in the textarea, so the screen reader can read back a deletion.
        textarea.value = 'ls -l'

        select('')
        parsed()

        expect(textarea.value).toBe('ls -l')
      })

      it('forgets its text once something else has replaced it', () => {
        select('npm')
        textarea.value = 'ls'
        select('')
        expect(textarea.value).toBe('ls')
        textarea.value = 'npm'

        select('')

        expect(textarea.value).toBe('npm')
      })
    })

    /**
     * ⚠️ An input method composes its text in the textarea, so a write there
     * mid-composition loses what the user is typing.
     */
    describe('while an input method composes', () => {
      it('writes nothing between compositionstart and compositionend', () => {
        textarea.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
        textarea.value = 'にほ'

        select('npm ERR! code E404')
        expect(textarea.value).toBe('にほ')

        textarea.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
        select('npm ERR! code E404')
        expect(textarea.value).toBe('npm ERR! code E404')
      })

      it('leaves the staged text for a key the browser marks as composing', () => {
        select('npm ERR! code E404')

        expect(press({ key: 'a', keyCode: 65, isComposing: true })).toBe(true)
        expect(textarea.value).toBe('npm ERR! code E404')
      })

      it('takes the staged text back for a key an input method types directly, which reports code 229 outside a composition', () => {
        select('npm ERR! code E404')

        expect(press({ key: 'Process', keyCode: 229 })).toBe(true)
        expect(textarea.value).toBe('')
      })
    })

    describe('keys', () => {
      it.each([
        ['Shift', 16],
        ['Control', 17],
        ['Alt', 18],
        ['Meta', 91],
        ['Meta', 92],
        ['ContextMenu', 93],
        ['Meta', 224],
        ['Meta', 0],
      ])('leaves the staged text for %s (%i) pressed on its own, as Cmd goes down ahead of C', (key, keyCode) => {
        select('npm ERR! code E404')

        expect(press({ key, keyCode, metaKey: key === 'Meta' })).toBe(true)
        expect(textarea.value).toBe('npm ERR! code E404')
      })

      it('hands Ctrl+C with nothing selected to xterm', () => {
        // On the interactive terminal this is the shell's interrupt.
        expect(press({ key: 'c', keyCode: 67, ctrlKey: true })).toBe(true)
      })

      it('takes the staged text back on any other key, so a typed character does not land on it', () => {
        select('npm ERR! code E404')

        expect(press({ key: 'a', keyCode: 65 })).toBe(true)
        expect(textarea.value).toBe('')
      })

      it('leaves a character already typed in the textarea when the next key goes down', () => {
        textarea.value = 'l'

        expect(press({ key: 's', keyCode: 83 })).toBe(true)
        expect(textarea.value).toBe('l')
      })

      it.each(['keyup', 'keypress'])('leaves the staged text on %s', (type) => {
        select('npm ERR! code E404')

        expect(press({ key: 'Escape', keyCode: 27 }, type)).toBe(true)
        expect(press({ key: 'a', keyCode: 65 }, type)).toBe(true)
        expect(textarea.value).toBe('npm ERR! code E404')
      })

      it('stages the selection again as a key that leaves it in place comes up, so Safari still has it to copy', () => {
        select('npm ERR! code E404')
        textarea.focus()

        expect(press({ key: 'ArrowDown', keyCode: 40 })).toBe(true)
        expect(press({ key: 'ArrowDown', keyCode: 40 }, 'keyup')).toBe(true)

        expect(textarea.value).toBe('npm ERR! code E404')
        expect(wholeValueSelected()).toBe(true)
      })

      it('stages nothing as a key comes up once the selection is gone', () => {
        select('npm ERR! code E404')

        press({ key: 'a', keyCode: 65 })
        select('')
        press({ key: 'a', keyCode: 65 }, 'keyup')

        expect(textarea.value).toBe('')
      })
    })

    /**
     * Safari offers Copy on the right-click menu only for a selection that is
     * already there when the menu opens.
     */
    describe('a right click', () => {
      beforeEach(() => {
        vi.spyOn(screen, 'getBoundingClientRect').mockReturnValue({ left: 100, top: 50 } as DOMRect)
      })

      it('moves the textarea under the pointer, focuses it and selects the selection there', () => {
        select('npm ERR! code E404')
        // As though something else took the textarea's text since the selection was made.
        textarea.value = ''

        mouseDown(screen, 2, 150, 80)

        expect(textarea.style.left).toBe('40px')
        expect(textarea.style.top).toBe('20px')
        expect(textarea.style.width).toBe('20px')
        expect(textarea.style.height).toBe('20px')
        expect(textarea.style.zIndex).toBe('1000')
        expect(document.activeElement).toBe(textarea)
        expect(textarea.value).toBe('npm ERR! code E404')
        expect(wholeValueSelected()).toBe(true)
      })

      it('leaves the textarea alone with nothing selected', () => {
        mouseDown(screen, 2, 150, 80)

        expect(textarea.style.left).toBe('')
        expect(document.activeElement).not.toBe(textarea)
      })

      it('leaves the textarea alone for a left click', () => {
        select('npm ERR! code E404')

        mouseDown(screen, 0, 150, 80)

        expect(textarea.style.left).toBe('')
      })

      it('ignores a right click outside the terminal', () => {
        select('npm ERR! code E404')

        mouseDown(document.body, 2, 150, 80)

        expect(textarea.style.left).toBe('')
        expect(document.activeElement).not.toBe(textarea)
      })
    })

    describe('once disposed', () => {
      let addonHandler: (event: KeyboardEvent) => boolean
      let removed: unknown[][]

      beforeEach(() => {
        select('npm ERR! code E404')
        addonHandler = keyHandler
        const removeEventListener = vi.spyOn(window, 'removeEventListener')
        addon.dispose()
        removed = removeEventListener.mock.calls.map(([type, , options]) => [type, options])
        removeEventListener.mockRestore()
      })

      it('leaves a key handler of its own in the slot, which hands every key to xterm', () => {
        // xterm keeps the last handler attached, so the slot must not go on holding the addon.
        expect(keyHandler).not.toBe(addonHandler)
        expect(press({ key: 'c', keyCode: 67, ctrlKey: true })).toBe(true)
        expect(press({ key: 'Escape', keyCode: 27 })).toBe(true)
      })

      it('stops listening to the terminal and the page', () => {
        expect(selectionChanged.size).toBe(0)
        expect(writeParsed.size).toBe(0)
        expect(removed).toEqual([
          [
            'focus',
            { capture: true },
          ],
          [
            'compositionstart',
            { capture: true },
          ],
          [
            'compositionend',
            { capture: true },
          ],
          [
            'mousedown',
            { capture: true },
          ],
        ])
        textarea.value = ''

        textarea.focus()
        mouseDown(screen, 2, 150, 80)

        expect(textarea.value).toBe('')
        expect(textarea.style.left).toBe('')
      })
    })
  })

  describe('copy, Tab and Escape on a read-only terminal', () => {
    it.each(COPY_KEYS)('leaves %s with a selection to the browser, which copies', (_name, init) => {
      select('npm ERR! code E404')

      expect(press(init)).toBe(false)
      expect(textarea.value).toBe('npm ERR! code E404')
    })

    it.each([
      ['Tab', 9],
      ['Escape', 27],
    ])('lets %s through to the page', (key, keyCode) => {
      select('npm ERR! code E404')

      expect(press({ key, keyCode })).toBe(false)
      expect(textarea.value).toBe('npm ERR! code E404')
    })
  })

  describe('copy, Tab and Escape on an interactive terminal', () => {
    beforeEach(() => {
      options.disableStdin = false
    })

    it.each(COPY_KEYS)('hands %s with a selection to xterm as before', (_name, init) => {
      select('npm ERR! code E404')

      expect(press(init)).toBe(true)
      expect(textarea.value).toBe('npm ERR! code E404')
    })

    it.each([
      ['Tab', 9],
      ['Escape', 27],
    ])('hands %s to xterm like any other key, taking the staged text back', (key, keyCode) => {
      select('npm ERR! code E404')

      expect(press({ key, keyCode })).toBe(true)
      expect(textarea.value).toBe('')
    })
  })

  it('reads whether the terminal is read-only when the key arrives', () => {
    // xterm's own option is the one record of it, so the addon reads it on every key rather than once.
    select('npm ERR! code E404')
    options.disableStdin = false

    expect(press({ key: 'Escape', keyCode: 27 })).toBe(true)
  })
})
