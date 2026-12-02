import type { IDisposable, ITerminalAddon, Terminal } from '@xterm/xterm'

/**
 * Keeps a terminal's selection ready for the browser's own Copy.
 *
 * xterm draws its selection rather than making a selection on the page, and
 * fills the clipboard from its own `copy` listener. Safari offers Copy, from
 * Cmd+C or the right-click menu, only while the page holds a real selection,
 * and it checks before any `copy` event fires, so Cmd+C on a terminal leaves the
 * clipboard as it was. This addon puts the selected text in xterm's hidden
 * textarea and selects it there while the textarea has focus, which gives
 * Safari a selection to copy. xterm's listener still supplies the text in every
 * browser.
 *
 * That textarea is also where typing goes, so the staged text comes out as a
 * key goes down and goes back in as the key comes up, if the selection is still
 * there. The addon takes back only the text it put there itself: an input
 * method's composition stays where it is, and nothing is written while a
 * composition is under way. The characters a screen reader echoes stay too,
 * except while text is selected: staging writes over them, so a deletion right
 * after a selection is not read back. The staged text goes as soon as there is
 * no selection to copy, which includes old lines dropping off the scrollback, as
 * that clears xterm's selection without a selection change.
 *
 * The addon also fills the terminal's one custom key handler, so a handler
 * attached after it would replace it. A read-only terminal lets the browser
 * copy on Ctrl+C, where xterm would turn the key into an interrupt and cancel
 * it, and lets Tab and Escape through, so focus can leave a view with nothing to
 * type into and Escape still closes its modal.
 */

/** Key codes as xterm's own keyboard handling reads them: C is 67 on any layout, where `key` names the layout's own letter. */
const KEY_TAB = 9
const KEY_ESCAPE = 27
const KEY_C = 67

/** Shift, Ctrl, Alt and each code a Meta key reports. */
const MODIFIER_KEY_CODES = new Set([16, 17, 18, 91, 92, 93, 224])

/** On the window in the capture phase: ahead of xterm, and in place before the terminal has an element. */
const LISTENER_OPTIONS = { capture: true } as const

/**
 * Whether a key is a modifier pressed on its own, by the test in xterm's
 * private `wasModifierKeyOnlyEvent` (`src/browser/CoreBrowserTerminal.ts`).
 * Meta counts: the Cmd press ahead of C must leave the staged text in place, or
 * Safari has nothing to copy.
 */
function isModifierOnly(event: KeyboardEvent): boolean {
  return MODIFIER_KEY_CODES.has(event.keyCode) || event.key === 'Meta'
}

export class SelectionCopyAddon implements ITerminalAddon {
  private terminal?: Terminal
  private subscriptions: IDisposable[] = []
  // This holds the text the addon last put in the textarea, and is empty once the addon has taken that text back.
  private staged = ''
  // This is true between an input method's compositionstart and compositionend on this terminal's textarea.
  private composing = false

  private readonly onFocus = (event: FocusEvent): void => {
    if (event.target === this.terminal?.textarea) {
      this.sync()
    }
  }

  private readonly onCompositionStart = (event: CompositionEvent): void => {
    if (event.target === this.terminal?.textarea) {
      this.composing = true
    }
  }

  private readonly onCompositionEnd = (event: CompositionEvent): void => {
    if (event.target === this.terminal?.textarea) {
      this.composing = false
    }
  }

  /**
   * A right mousedown with a selection readies the textarea before the menu
   * opens: under the pointer, focused and holding the selection, so the menu
   * opens on a real selection. xterm does the same at `contextmenu`, which
   * Safari does not answer with Copy. The move mirrors xterm's private
   * `moveTextAreaUnderMouseCursor` (`src/browser/Clipboard.ts`).
   */
  private readonly onMouseDown = (event: MouseEvent): void => {
    const terminal = this.terminal
    if (event.button !== 2 || !terminal?.element || !(event.target instanceof Node) || !terminal.element.contains(event.target) || !terminal.hasSelection()) {
      return
    }
    const textarea = terminal.textarea
    const screen = terminal.element.querySelector<HTMLElement>('.xterm-screen')
    if (!textarea || !screen) {
      return
    }
    const bounds = screen.getBoundingClientRect()
    textarea.style.width = '20px'
    textarea.style.height = '20px'
    textarea.style.left = `${event.clientX - bounds.left - 10}px`
    textarea.style.top = `${event.clientY - bounds.top - 10}px`
    textarea.style.zIndex = '1000'
    textarea.focus()
    this.stage()
  }

  /**
   * xterm asks this about every key going down, coming up or pressed, before
   * it handles the key itself, and leaves the key to the browser when it gets
   * false. A key going down or coming up can change the staged text, and a
   * key pressed changes nothing.
   */
  private readonly onKey = (event: KeyboardEvent): boolean => {
    const terminal = this.terminal
    if (!terminal || isModifierOnly(event) || this.isComposing(event)) {
      return true
    }
    if (event.type === 'keyup') {
      // A key that leaves the selection in place, like an arrow on a read-only view or Shift+PageUp scrolling the shell, took the staged text out on its way
      // down, and Safari has nothing to copy until it goes back.
      if (!this.staged && terminal.hasSelection()) {
        this.stage()
      }
      return true
    }
    if (event.type !== 'keydown') {
      return true
    }
    const readOnly = terminal.options.disableStdin === true
    if ((event.ctrlKey || event.metaKey) && event.keyCode === KEY_C && terminal.hasSelection()) {
      // xterm turns Ctrl+C into an interrupt and cancels the key. A read-only terminal has nothing to interrupt, so the browser copies instead.
      return !readOnly
    }
    if (readOnly && (event.keyCode === KEY_TAB || event.keyCode === KEY_ESCAPE)) {
      // xterm cancels Tab and Escape, which would keep focus in a view with nothing to type into and stop Escape from closing its modal.
      return false
    }
    // Anything else is typing or moving on, and a typed character must not land on top of the staged text.
    this.unstage()
    return true
  }

  public activate(terminal: Terminal): void {
    this.terminal = terminal
    terminal.attachCustomKeyEventHandler(this.onKey)
    this.subscriptions = [
      terminal.onSelectionChange(() => this.sync()),
      // A scrollback trim clears the selection without a selection change. There is nothing to check while nothing is staged.
      terminal.onWriteParsed(() => {
        if (this.staged && !terminal.hasSelection()) {
          this.unstage()
        }
      }),
    ]
    window.addEventListener('focus', this.onFocus, LISTENER_OPTIONS)
    window.addEventListener('compositionstart', this.onCompositionStart, LISTENER_OPTIONS)
    window.addEventListener('compositionend', this.onCompositionEnd, LISTENER_OPTIONS)
    window.addEventListener('mousedown', this.onMouseDown, LISTENER_OPTIONS)
  }

  public dispose(): void {
    // xterm holds one custom key handler, so a pass-through one takes this addon's place.
    this.terminal?.attachCustomKeyEventHandler(() => true)
    for (const subscription of this.subscriptions) {
      subscription.dispose()
    }
    this.subscriptions = []
    this.terminal = undefined
    this.staged = ''
    this.composing = false
    window.removeEventListener('focus', this.onFocus, LISTENER_OPTIONS)
    window.removeEventListener('compositionstart', this.onCompositionStart, LISTENER_OPTIONS)
    window.removeEventListener('compositionend', this.onCompositionEnd, LISTENER_OPTIONS)
    window.removeEventListener('mousedown', this.onMouseDown, LISTENER_OPTIONS)
  }

  /**
   * Whether an input method is composing: between its compositionstart and compositionend, or on a key the browser marks as composing. A key an input
   * method types directly, outside a composition, reports code 229 too, and it is not composing: the staged text has to go before it, or xterm reads the
   * replaced selection as a deletion and sends the shell a DEL in place of the character.
   */
  private isComposing(event: KeyboardEvent): boolean {
    return this.composing || event.isComposing
  }

  /** Stage the selection when there is one, or else take back what was staged. */
  private sync(): void {
    if (this.terminal?.hasSelection()) {
      this.stage()
    } else {
      this.unstage()
    }
  }

  /**
   * Put the selection in the textarea, and select it there while the textarea
   * has focus: selecting it without focus would move focus to it.
   */
  private stage(): void {
    const terminal = this.terminal
    const textarea = terminal?.textarea
    if (!terminal || !textarea || this.composing) {
      return
    }
    this.staged = terminal.getSelection()
    textarea.value = this.staged
    if (textarea.ownerDocument.activeElement === textarea) {
      textarea.select()
    }
  }

  /** Empty the textarea while it still holds the staged text, and forget that text whatever the textarea holds, as anything else there is not this addon's. */
  private unstage(): void {
    const textarea = this.terminal?.textarea
    if (this.composing) {
      return
    }
    if (textarea && this.staged && textarea.value === this.staged) {
      textarea.value = ''
    }
    this.staged = ''
  }
}
