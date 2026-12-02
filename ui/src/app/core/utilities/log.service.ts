import type { LogFilter, LogLine } from '@/app/core/utilities/log-lines'
import type { Observable } from 'rxjs'

import { HttpResponse } from '@angular/common/http'
import { computed, createEnvironmentInjector, EnvironmentInjector, inject, Injectable, OnDestroy, signal } from '@angular/core'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslateService } from '@ngx-translate/core'
import { ToastrService } from 'ngx-toastr'
import { defer, Subject } from 'rxjs'
import { startWith, takeUntil } from 'rxjs/operators'

import { ApiService } from '@/app/core/communication/api.service'
import { OwnedIoNamespace, WsService } from '@/app/core/communication/ws.service'
import { ConfirmComponent } from '@/app/core/components/confirm/confirm.component'
import { CONFIRM_MODAL_DATA } from '@/app/core/modal-data-tokens'
import { SAVE_AS } from '@/app/core/utilities/file-saver.factory'
import { isLogFiltered, LogLineReader, matchesLogFilter, NO_LOG_FILTER } from '@/app/core/utilities/log-lines'
import { toPlainLogText } from '@/app/core/utilities/log-render'

/**
 * A change to what the log view shows: every line it shows, drawn again, the lines that follow the ones it shows, or a
 * notice about the connection, shown until the next redraw. `tail` is the partial line the server has sent so far, or
 * null while a filter is set, since a filter reads only whole lines. An append is `live` once the server has sent the
 * tail of the log it opens the connection with, so its lines are new to the log.
 */
export type LogUpdate
  = | { readonly kind: 'append', readonly lines: readonly LogLine[], readonly live: boolean, readonly tail: string | null }
    | { readonly kind: 'notice', readonly text: string }
    | { readonly kind: 'redraw', readonly lines: readonly LogLine[], readonly tail: string | null }

/**
 * The most lines kept. The bound keeps a log page that is left open from growing without end, and a filter still finds
 * a source's lines from well back in the log.
 */
export const MAX_LINES = 10000

// The terminal size `tail-log` sends. Only the pty log methods (a log file, systemd or a custom command) read it, to size
// the pty they run the command in, and production always runs the native method, which reads none.
const TAIL_LOG_SIZE = { cols: 80, rows: 24 }

/**
 * The log one view shows: its stream, its lines, its sources and its filter. Each host of the log view provides its
 * own, which streams over a connection of its own and closes it when the host goes, so views open at once share none
 * of it, and closing one leaves the others streaming. That is also why it names no injector to be provided in.
 */
// eslint-disable-next-line angular/use-injectable-provided-in
@Injectable()
export class LogService implements OnDestroy {
  private $saveAs = inject(SAVE_AS)
  private injector = inject(EnvironmentInjector)
  private $api = inject(ApiService)
  private $modal = inject(NgbModal)
  private $toastr = inject(ToastrService)
  private $translate = inject(TranslateService)
  private $ws = inject(WsService)
  private io: OwnedIoNamespace | null = null
  private destroyed = false
  private readonly destroy$ = new Subject<void>()
  private readonly changes = new Subject<LogUpdate>()

  // The lines received, oldest first, and how many of them each source has, so a source leaves the list once its
  // last line is dropped.
  private readonly reader = new LogLineReader()
  private lines: LogLine[] = []
  private readonly sourceCounts = new Map<string, number>()
  private readonly seenSources = signal<readonly string[]>([])

  // Whether the server has sent the tail of the log that each connection opens with, so the lines it sends from then
  // on are new.
  private live = false

  // The one filter that this log's view and its download apply.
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

  /**
   * Every change to what the log view shows. A new subscriber first receives a redraw of the lines kept so far, so a
   * view that opens after the stream started misses nothing.
   */
  public readonly updates: Observable<LogUpdate> = defer(() => this.changes.pipe(startWith(this.redrawUpdate())))

  /**
   * Stream the log into the view.
   * @param filter - the filter to start with, where the default passes every line
   */
  public startLog(filter: LogFilter = NO_LOG_FILTER): void {
    // A host can start its log after a request or a timer, by when it may be gone, and a connection opened then would
    // have nothing left to close it.
    if (this.destroyed) {
      return
    }

    this.filter.set(filter)

    // Connect to the websocket endpoint, on a socket of this log's own.
    const io = this.$ws.connectToOwnedNamespace('log')
    this.io = io

    // Start the log session when the socket is connected.
    // `connected` is a ReplaySubject(1), so this subscription reliably fires
    // for a socket that connects before it attaches. Do NOT also emit
    // `tail-log` synchronously here, or the server will attach two log streams
    // to this socket and every line is delivered twice (see #2806).
    io.connected
      .pipe(takeUntil(this.destroy$))
      .subscribe(() => {
        // The server sends the tail of the log again, so the lines and sources kept from the last connection go, the
        // view starts over empty, the lines are not live until that tail is sent, and the filter stays.
        this.forgetLines()
        this.live = false
        this.changes.next(this.redrawUpdate())
        io.socket.emit('tail-log', TAIL_LOG_SIZE)
      })

    // The notice stays in the view until the reconnection redraws it.
    io.socket.on('disconnect', () => {
      this.changes.next({
        kind: 'notice',
        text: this.$translate.instant('logs.disconnected'),
      })
    })

    io.socket.on('live', () => {
      this.live = true
    })

    // Subscribe to incoming data events from server to client
    io.socket.on('stdout', (data: string) => {
      const lines = this.reader.read(data)
      this.keepLines(lines)

      // Unfiltered, every line reaches the view, and so does the partial line after them. Filtered, only the whole
      // lines that pass do, and a partial line waits until the rest of it arrives.
      const filter = this.filter()
      if (!isLogFiltered(filter)) {
        this.changes.next({
          kind: 'append',
          lines,
          live: this.live,
          tail: this.reader.tail,
        })
        return
      }
      const shown = lines.filter(line => matchesLogFilter(line, filter))
      if (shown.length > 0) {
        this.changes.next({
          kind: 'append',
          lines: shown,
          live: this.live,
          tail: null,
        })
      }
    })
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

  private applyFilter(filter: LogFilter): void {
    this.filter.set(filter)
    this.changes.next(this.redrawUpdate())
  }

  // Every kept line the filter passes. Unfiltered, the partial line after them comes too, as it reads on screen.
  private redrawUpdate(): LogUpdate {
    const filter = this.filter()
    if (!isLogFiltered(filter)) {
      return {
        kind: 'redraw',
        lines: [...this.lines],
        tail: this.reader.tail,
      }
    }
    return {
      kind: 'redraw',
      lines: this.lines.filter(line => matchesLogFilter(line, filter)),
      tail: null,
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
        this.changes.next(this.redrawUpdate())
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

  /** Stop streaming the log when its host goes, and close the connection that is this log's own. */
  public ngOnDestroy(): void {
    this.destroyed = true
    this.destroy$.next()
    this.destroy$.complete()

    // No one else listens on this socket, so every listener comes off before it closes, and its own disconnect reaches
    // nothing here. Disconnecting it is what tells the server to stop streaming.
    this.io?.socket.removeAllListeners()
    this.io?.end()
  }
}
