import type { LogFilter, LogLine } from '@/app/core/utilities/log-lines'
import type { FitAddon } from '@xterm/addon-fit'
import type { WebLinksAddon } from '@xterm/addon-web-links'
import type { ITerminalOptions, Terminal } from '@xterm/xterm'

import { HttpResponse } from '@angular/common/http'
import { computed, createEnvironmentInjector, ElementRef, EnvironmentInjector, inject, Injectable, signal } from '@angular/core'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslateService } from '@ngx-translate/core'
import { ToastrService } from 'ngx-toastr'
import { Subject } from 'rxjs'
import { debounceTime, takeUntil } from 'rxjs/operators'

import { ApiService } from '@/app/core/communication/api.service'
import { IoNamespace, WsService } from '@/app/core/communication/ws.service'
import { ConfirmComponent } from '@/app/core/components/confirm/confirm.component'
import { CONFIRM_MODAL_DATA } from '@/app/core/modal-data-tokens'
import { SAVE_AS } from '@/app/core/utilities/file-saver.factory'
import { isLogFiltered, LogLineReader, matchesLogFilter, NO_LOG_FILTER } from '@/app/core/utilities/log-lines'
import { toPlainLogText } from '@/app/core/utilities/log-render'
import { TERMINAL_FACTORY } from '@/app/core/utilities/terminal.factory'

/**
 * xterm.js always renders a hidden <textarea class="xterm-helper-textarea"> to
 * capture keyboard input. With `disableStdin: true` xterm marks it read-only
 * itself, but it stays in the DOM and the tab order, and screen readers find
 * it as a "Terminal input" form field, although on read-only views (logs,
 * install progress, restore output) there's nothing to type into it.
 *
 * The patch runs at once, again on a few short timers, and whenever the host's
 * subtree changes, until the caller's disposer releases the observer.
 *
 * Returns a disposer the caller must invoke when the terminal goes away, to
 * release the observer.
 */
export function hideXtermInputFromScreenReader(host: HTMLElement): () => void {
  const apply = () => {
    const ta = host.querySelector('.xterm-helper-textarea') as HTMLTextAreaElement | null
    if (!ta) {
      return
    }
    // Hide from the AX tree and the tab order, but DO NOT set `disabled` and
    // DO NOT blur it. xterm focuses this textarea on every mouse down, so the
    // `copy` event the browser fires for Ctrl+C/Cmd+C starts at the textarea
    // and bubbles up to xterm's copy handler on the terminal element. A
    // disabled textarea can't take focus and a blurred one no longer holds it,
    // either of which silently breaks copy on every read-only view that uses
    // this helper.
    // `aria-hidden` + `tabindex="-1"` keep it off the screen reader and out of
    // the tab order, while leaving click/programmatic focus intact.
    ta.setAttribute('aria-hidden', 'true')
    ta.setAttribute('tabindex', '-1')
  }

  apply()
  setTimeout(apply, 0)
  setTimeout(apply, 50)
  setTimeout(apply, 250)

  const observer = new MutationObserver(apply)
  observer.observe(host, { childList: true, subtree: true })

  return () => observer.disconnect()
}

// The most lines kept for redrawing the view. The bound keeps a log page that is left open from growing without end,
// and it reaches well past the terminal's own scrollback, so a filter finds a source's lines from further back than the
// screen keeps.
const MAX_LINES = 10000

@Injectable({
  providedIn: 'root',
})
export class LogService {
  private $saveAs = inject(SAVE_AS)
  private $terminals = inject(TERMINAL_FACTORY)
  private injector = inject(EnvironmentInjector)
  private $api = inject(ApiService)
  private $modal = inject(NgbModal)
  private $toastr = inject(ToastrService)
  private $translate = inject(TranslateService)
  private $ws = inject(WsService)
  private io!: IoNamespace
  private fitAddon!: FitAddon
  private webLinksAddon!: WebLinksAddon
  private resize!: Subject<{ cols: number, rows: number }>
  private elementResize: Subject<void> | undefined
  private destroy$ = new Subject<void>()
  private xtermA11yDisposer: (() => void) | null = null

  // The lines received, oldest first, and how many of them each source has, so a source leaves the list once its
  // last line is dropped.
  private readonly reader = new LogLineReader()
  private lines: LogLine[] = []
  private readonly sourceCounts = new Map<string, number>()
  private readonly seenSources = signal<readonly string[]>([])

  // The one filter that the view, the plugin log window and the download all apply.
  private readonly filter = signal<LogFilter>(NO_LOG_FILTER)

  /** The sources selected in the filter, where none selected means every source. */
  public readonly selectedSources = computed(() => this.filter().sources)

  /**
   * Every source with a kept line, sorted, and any source still selected, so a selection whose lines have all been
   * dropped can still be cleared.
   */
  public readonly sources = computed(() => {
    const sources = new Set(this.seenSources())
    for (const source of this.selectedSources()) {
      sources.add(source)
    }
    return [...sources].sort((a, b) => a.localeCompare(b))
  })

  public term!: Terminal

  /**
   * Open a read-only terminal on the element and stream the log into it.
   * @param targetElement - the element to open the terminal in
   * @param termOpts - xterm options, which are always made read-only
   * @param elementResize - emits when the element changes size, to refit the terminal
   * @param filter - the filter to start with, where the default passes every line
   */
  public startTerminal(
    targetElement: ElementRef,
    termOpts: ITerminalOptions = {},
    elementResize?: Subject<void>,
    filter: LogFilter = NO_LOG_FILTER,
  ) {
    // Each start sets the whole filter, so a terminal never starts with a search or a selection that an earlier one left.
    this.filter.set(filter)

    // Handle element resize events
    this.elementResize = elementResize

    // Connect to the websocket endpoint
    this.io = this.$ws.connectToNamespace('log')

    // Create addons
    this.fitAddon = this.$terminals.createFitAddon()
    this.webLinksAddon = this.$terminals.createWebLinksAddon()

    // Create a terminal instance (always read-only)
    this.term = this.$terminals.createTerminal({ ...termOpts, disableStdin: true })

    // Load addons
    this.term.loadAddon(this.fitAddon)
    this.term.loadAddon(this.webLinksAddon)

    // Create a subject to listen for resize events
    this.resize = new Subject<{ cols: number, rows: number }>()

    // Open the terminal in the target element
    this.term.open(targetElement.nativeElement)

    // xterm.js always renders a hidden <textarea.xterm-helper-textarea> to
    // capture keyboard input. On read-only views (`disableStdin: true`) that
    // textarea swallows nothing — but screen readers still find it as a
    // focusable "Terminal input" form field. Hide it from the AX tree.
    this.xtermA11yDisposer?.()
    this.xtermA11yDisposer = hideXtermInputFromScreenReader(targetElement.nativeElement)

    // Fit to the element
    setTimeout(() => {
      this.fitAddon.fit()
    })

    // Start the terminal session when the socket is connected.
    // `IoNamespace.connected` is a ReplaySubject(1), so this subscription
    // reliably fires for both fresh and cache-hit paths — do NOT also emit
    // `tail-log` synchronously here, or the server will attach two log streams
    // to this socket and every line is delivered twice (see #2806).
    this.io.connected!
      .pipe(takeUntil(this.destroy$))
      .subscribe(() => {
        // The server sends the tail of the log again, so the lines and sources kept from the last connection go and
        // the filter stays.
        this.term.reset()
        this.forgetLines()
        this.io.socket.emit('tail-log', { cols: this.term.cols, rows: this.term.rows })
      })

    // Handle disconnect events
    this.io.socket.on('disconnect', () => {
      this.term.write('\n\r\n\rWebsocket failed to connect. Is the server running?\n\r\n\r')
    })

    // Send resize events to server
    this.resize
      .pipe(
        debounceTime(500),
        takeUntil(this.destroy$),
      )
      .subscribe((size) => {
        this.io.socket.emit('resize', size)
      })

    // Subscribe to incoming data events from server to client
    this.io.socket.on('stdout', (data: string) => {
      const lines = this.reader.read(data)
      this.keepLines(lines)

      // Unfiltered, the stream reaches the terminal exactly as it was sent. Filtered, only the whole lines that pass
      // are written, and a partial line waits until the rest of it arrives.
      const filter = this.filter()
      if (!isLogFiltered(filter)) {
        this.term.write(data)
        return
      }
      for (const line of lines) {
        if (matchesLogFilter(line, filter)) {
          this.term.write(`${line.text}\n\r`)
        }
      }
    })

    // Handle resize events from the client
    this.term.onResize((size) => {
      this.resize.next(size)
    })

    if (this.elementResize) {
      // Subscribe to grid resize event
      this.elementResize
        .pipe(
          debounceTime(100),
          takeUntil(this.destroy$),
        )
        .subscribe({
          next: () => {
            this.fitAddon.fit()
          },
        })
    }
  }

  public setSearchFilter(filter: string): void {
    this.applyFilter({
      ...this.filter(),
      search: filter.toLowerCase(),
    })
  }

  public clearSearchFilter(): void {
    this.applyFilter({
      ...this.filter(),
      search: null,
    })
  }

  public getSearchFilter(): string | null {
    return this.filter().search
  }

  /**
   * Select a source, or clear it when it is already selected.
   * @param source - the source to toggle
   */
  public toggleSourceFilter(source: string): void {
    const sources = new Set(this.filter().sources)
    if (!sources.delete(source)) {
      sources.add(source)
    }
    this.applyFilter({
      ...this.filter(),
      sources,
    })
  }

  /** Clear the selected sources, so every source shows again. */
  public clearSourceFilter(): void {
    this.applyFilter({
      ...this.filter(),
      sources: new Set(),
    })
  }

  public scrollToBottom(): void {
    if (this.term) {
      // Use setTimeout to ensure scrolling happens after any pending terminal updates
      setTimeout(() => this.term.scrollToLine(this.term.buffer.active.length), 10)
    }
  }

  private applyFilter(filter: LogFilter): void {
    this.filter.set(filter)
    this.redraw()
  }

  private redraw(): void {
    if (!this.term) {
      return
    }

    this.term.clear()

    // Unfiltered, every kept line and the partial line after them go back in one write, as they read on screen.
    const filter = this.filter()
    if (!isLogFiltered(filter)) {
      const text = this.lines.map(line => `${line.text}\n\r`).join('') + this.reader.tail
      if (text) {
        this.term.write(text)
      }
      return
    }
    for (const line of this.lines) {
      if (matchesLogFilter(line, filter)) {
        this.term.write(`${line.text}\n\r`)
      }
    }
  }

  // Keep the lines a chunk completes, dropping the oldest beyond the limit once per chunk rather than once per line,
  // and publish the sources only when one arrives or leaves.
  private keepLines(lines: readonly LogLine[]): void {
    let sourcesChanged = false
    for (const line of lines) {
      this.lines.push(line)
      if (line.source !== null) {
        const count = this.sourceCounts.get(line.source) ?? 0
        this.sourceCounts.set(line.source, count + 1)
        sourcesChanged ||= count === 0
      }
    }

    const excess = this.lines.length - MAX_LINES
    if (excess > 0) {
      for (const line of this.lines.splice(0, excess)) {
        if (line.source === null) {
          continue
        }
        const count = this.sourceCounts.get(line.source)! - 1
        if (count > 0) {
          this.sourceCounts.set(line.source, count)
        } else {
          this.sourceCounts.delete(line.source)
          sourcesChanged = true
        }
      }
    }

    if (sourcesChanged) {
      this.seenSources.set(Array.from(this.sourceCounts.keys()))
    }
  }

  private forgetLines(): void {
    this.reader.reset()
    this.lines = []
    this.sourceCounts.clear()
    this.seenSources.set([])
  }

  /**
   * Save the log, after a warning that it can hold secrets. While a filter is set, the whole file is read through the
   * same filter as the view and saved without its colors.
   * @param fileName - the name to save it under
   */
  public async downloadLogFile(fileName = 'homebridge.log.txt'): Promise<void> {
    const injector = createEnvironmentInjector([
      {
        provide: CONFIRM_MODAL_DATA,
        useValue: {
          title: this.$translate.instant('logs.title_download_log_file'),
          message: this.$translate.instant('logs.download_warning'),
          confirmButtonLabel: this.$translate.instant('form.button_download'),
          faIconClass: 'fas fa-user-secret primary-text',
        },
      },
    ], this.injector)

    const ref = this.$modal.open(ConfirmComponent, {
      size: 'lg',
      backdrop: 'static',
      injector,
    })

    try {
      await ref.result
      try {
        this.$saveAs(await this.fetchLogFile(this.filter()), fileName)
      } catch (err) {
        let message: string | undefined
        try {
          if (err && typeof err === 'object' && 'error' in err) {
            const errorText = await (err as { error: Blob }).error.text()
            message = JSON.parse(errorText).message
          }
        } catch (error) {
          console.error(error)
        }
        this.$toastr.error(message || this.$translate.instant('logs.download.error'), this.$translate.instant('toast.title_error'))
      }
    } catch {
      // Modal dismissed, do nothing
    }
  }

  private async fetchLogFile(filter: LogFilter): Promise<Blob> {
    // Unfiltered, the server's own copy of the file, without colors, is saved as it is.
    if (!isLogFiltered(filter)) {
      const res = await this.$api.get('/platform-tools/hb-service/log/download', { observe: 'response', responseType: 'blob' }) as HttpResponse<Blob>
      return res.body!
    }

    // The colors are what tell the sources apart, so a filtered download asks for them and takes them out afterwards.
    const res = await this.$api.get('/platform-tools/hb-service/log/download', {
      observe: 'response',
      params: { color: 'yes' },
      responseType: 'blob',
    }) as HttpResponse<Blob>
    const reader = new LogLineReader()
    const lines = reader.read(await res.body!.text()).concat(reader.end())
    const kept = lines.filter(line => matchesLogFilter(line, filter)).map(line => toPlainLogText(line.text))
    return new Blob([
      kept.join('\n'),
    ], { type: 'text/plain' })
  }

  public async truncateLogFile(): Promise<void> {
    const injector = createEnvironmentInjector([
      {
        provide: CONFIRM_MODAL_DATA,
        useValue: {
          title: this.$translate.instant('logs.title_truncate_log_file'),
          message: this.$translate.instant('logs.truncate_log_warning'),
          confirmButtonLabel: this.$translate.instant('form.button_delete'),
          confirmButtonClass: 'btn-danger',
          faIconClass: 'fas fa-circle-exclamation primary-text',
        },
      },
    ], this.injector)

    const ref = this.$modal.open(ConfirmComponent, {
      size: 'lg',
      backdrop: 'static',
      injector,
    })

    try {
      await ref.result
      try {
        await this.$api.put('/platform-tools/hb-service/log/truncate', {})
        this.$toastr.success(
          this.$translate.instant('logs.log_file_truncated'),
          this.$translate.instant('toast.title_success'),
        )
        // The truncated lines are gone from the file, so they go from the view and from any later redraw too.
        this.forgetLines()
        this.term?.clear()
      } catch (error) {
        console.error(error)
        const message = (error && typeof error === 'object' && 'error' in error && error.error && typeof error.error === 'object' && 'message' in error.error)
          ? String(error.error.message)
          : this.$translate.instant('logs.truncate.error')
        this.$toastr.error(message, this.$translate.instant('toast.title_error'))
      }
    } catch {
      // Modal dismissed, do nothing
    }
  }

  public destroyTerminal() {
    // Complete all subscriptions
    this.destroy$.next()
    this.destroy$.complete()

    // Remove socket event listeners before ending connection
    if (this.io && this.io.socket) {
      this.io.socket.removeAllListeners('stdout')
      this.io.socket.removeAllListeners('disconnect')
    }

    if (this.io) {
      this.io.end!()
    }

    if (this.term) {
      this.term.dispose()
    }

    this.xtermA11yDisposer?.()
    this.xtermA11yDisposer = null

    if (this.resize) {
      this.resize.complete()
    }

    if (this.elementResize) {
      this.elementResize.complete()
    }

    // Reset for next session
    this.destroy$ = new Subject<void>()
    this.forgetLines()
    this.filter.set(NO_LOG_FILTER)
  }
}
