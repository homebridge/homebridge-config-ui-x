import type { ITerminalOptions, Terminal as TerminalType } from '@xterm/xterm'

import { InjectionToken } from '@angular/core'
import { FitAddon } from '@xterm/addon-fit'
import { UnicodeGraphemesAddon } from '@xterm/addon-unicode-graphemes'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { Terminal } from '@xterm/xterm'

import { SelectionCopyAddon } from '@/app/core/utilities/selection-copy.addon'
import { TouchMomentumAddon } from '@/app/core/utilities/touch-momentum.addon'

/**
 * How the terminal and its addons get built.
 *
 * ⚠️ This exists so a spec can substitute a fake terminal. `vi.mock('@xterm/xterm')`
 * cannot: the unit-test builder compiles the app through its build target, which
 * bakes third-party imports into the app bundle, so a module mock registered in
 * the spec's own module graph never reaches the copy of xterm the component
 * holds — it quietly builds a real terminal instead, and every assertion reads
 * `undefined`. Angular DI is the one seam that survives bundling.
 */
export interface TerminalFactory {
  createTerminal: (options: ITerminalOptions) => TerminalType
  createFitAddon: () => FitAddon
  createWebLinksAddon: (handler?: (event: MouseEvent, uri: string) => void) => WebLinksAddon
}

export const TERMINAL_FACTORY = new InjectionToken<TerminalFactory>('TERMINAL_FACTORY', {
  providedIn: 'root',
  factory: () => ({
    createTerminal: (options) => {
      // The emoji width addon uses a proposed xterm API, so every terminal opts in here rather than through each caller's options.
      const terminal = new Terminal({ ...options, allowProposedApi: true })
      // Emoji and other wide characters take two cells, by current Unicode widths and whole grapheme clusters.
      terminal.loadAddon(new UnicodeGraphemesAddon())
      // Every terminal gets the long glide after a flick on a touch screen (#3125)
      terminal.loadAddon(new TouchMomentumAddon())
      // A selection copies with Cmd+C in Safari and from the right-click menu, and a read-only terminal copies on Ctrl+C.
      terminal.loadAddon(new SelectionCopyAddon())
      return terminal
    },
    createFitAddon: () => new FitAddon(),
    createWebLinksAddon: handler => new WebLinksAddon(handler),
  }),
})
