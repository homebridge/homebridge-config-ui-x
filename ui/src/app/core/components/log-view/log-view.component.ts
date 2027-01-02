import type { LogLighting } from '@/app/core/components/log-view/log-palette'
import type { LogLine } from '@/app/core/utilities/log-lines'
import type { LogLink, LogSegment, LogStyle } from '@/app/core/utilities/log-render'
import type { LogUpdate } from '@/app/core/utilities/log.service'

import { AfterViewInit, ChangeDetectionStrategy, Component, computed, DestroyRef, ElementRef, inject, input, viewChild, ViewEncapsulation } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { TranslatePipe, TranslateService } from '@ngx-translate/core'

import { runColors } from '@/app/core/components/log-view/log-palette'
import { SettingsService } from '@/app/core/ui/settings.service'
import { renderLogLine, toPlainLogText } from '@/app/core/utilities/log-render'
import { LogService } from '@/app/core/utilities/log.service'

/**
 * The most rows the view draws: the newest lines that pass the filter, as many as a terminal keeps in its scrollback
 * by default. Every row is laid out at its real height, so this bounds what a redraw costs, while `LogService` keeps a
 * longer history for its filters and downloads.
 */
export const MAX_ROWS = 1000

// How close to the end, in pixels, a reader can stop and still be following the newest row.
const PIN_TOLERANCE = 2

// The most lines read aloud from one batch, xterm's own limit, before one sentence says there is too much to read.
const MAX_LINES_ANNOUNCED = 20

// The segments of each line, worked out once, so a redraw of lines the view has shown before does not read them again.
const renderedLines = new WeakMap<LogLine, readonly LogSegment[]>()

/**
 * The Homebridge log, shown as page text: selected, copied and found with the browser's own tools, scrolled natively,
 * and read by a screen reader as rows of text. It draws the newest `MAX_ROWS` of what `LogService` sends it and
 * follows the newest row until the reader scrolls away from it.
 *
 * Screen readers hear the lines that are new to the log, and the notice that the connection dropped, from an announcer
 * of their own rather than from the rows, so the tail of the log that each connection opens with, a redraw and the line
 * still arriving are never read, and a burst is cut short as a terminal cuts one.
 */
@Component({
  selector: 'app-log-view',
  imports: [TranslatePipe],
  standalone: true,
  templateUrl: './log-view.component.html',
  styleUrl: './log-view.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The rows are built outside the template, so the stylesheet has to reach them, and every rule in it is scoped under
  // the view's own element rather than left global.
  // eslint-disable-next-line angular/use-component-view-encapsulation
  encapsulation: ViewEncapsulation.None,
  host: {
    '[class.log-view-dark]': 'lighting === \'dark\'',
    '[class.log-view-light]': 'lighting === \'light\'',
    '[style.--log-view-background]': 'colors().background',
    '[style.--log-view-foreground]': 'colors().foreground',
    '[style.--log-view-selection]': 'colors().selection',
    '[style.font-family]': 'font.family',
    '[style.font-size.px]': 'font.size',
    '[style.font-weight]': 'font.weight',
    '[style.line-height]': 'font.lineHeight',
  },
})
export class LogViewComponent implements AfterViewInit {
  private readonly $log = inject(LogService)
  private readonly $settings = inject(SettingsService)
  private readonly $translate = inject(TranslateService)
  private readonly destroyRef = inject(DestroyRef)

  /**
   * Whether the host shows the log to assistive technology. A collapsed dashboard widget does not, and then the log is
   * no tab stop and reads nothing aloud.
   */
  public readonly exposed = input(true)

  /**
   * Whether the view is in a widget on the status page. The box of a widget is lighter than the black behind a log
   * anywhere else, and colored text is measured against what is behind it.
   */
  public readonly widget = input(false)

  // The font and the lighting, read once when the view is made, and the colors for where the view is.
  protected readonly font = this.$settings.getTerminalFont()
  protected readonly colors = computed(() => this.$settings.getLogViewColors(this.widget()))
  protected readonly lighting: LogLighting = this.$settings.getEffectiveTerminalLightingMode()

  private readonly scroller = viewChild.required<ElementRef<HTMLElement>>('scroller')
  private readonly rows = viewChild.required<ElementRef<HTMLElement>>('rows')
  private readonly partial = viewChild.required<ElementRef<HTMLElement>>('partial')
  private readonly notice = viewChild.required<ElementRef<HTMLElement>>('notice')
  private readonly announcer = viewChild.required<ElementRef<HTMLElement>>('announcer')

  // Whether the browser keeps the rows under a reader in place by itself when rows above them go (CSS scroll anchoring).
  private readonly anchorsScrolling = globalThis.CSS?.supports?.('overflow-anchor', 'auto') ?? false

  // The inline style of each run style, worked out once, where null is plain text that needs no element of its own.
  private readonly styleProperties = new WeakMap<LogStyle, Partial<CSSStyleDeclaration> | null>()

  private tail = ''

  // Whether the view follows the newest row. The reader's own scrolling sets it, and a redraw sets it again.
  private pinned = true

  // The lines, and the latest partial line, waiting for the next animation frame.
  private waiting: LogLine[] = []
  private waitingTail: string | null | undefined
  private frame: number | null = null

  // The lines and the notice waiting to be read aloud with the next frame.
  private toAnnounce: string[] = []
  private noticeToAnnounce: string | null = null

  public ngAfterViewInit(): void {
    const scroller = this.scroller().nativeElement
    const listening = new AbortController()
    scroller.addEventListener('scroll', () => this.readScroll(), { passive: true, signal: listening.signal })

    // The view follows the newest row through every change of its box: the host resized, which wraps the rows again, a
    // search bar opened above it, and the view shown again after `display: none`. The rows change height otherwise only
    // when the view draws them, and it follows the newest row after each draw.
    const resizes = new ResizeObserver(() => this.followNewest())
    resizes.observe(scroller)

    this.destroyRef.onDestroy(() => {
      listening.abort()
      resizes.disconnect()
      this.cancelFrame()
    })

    this.$log.updates.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(update => this.apply(update))
  }

  private apply(update: LogUpdate): void {
    switch (update.kind) {
      case 'redraw':
        this.redraw(update.lines, update.tail)
        return
      case 'append':
        if (update.live) {
          this.hear(update.lines)
        }
        this.queue(update.lines, update.tail)
        return
      case 'notice':
        this.setNotice(update.text)
        this.followNewest()
        this.hearNotice(update.text)
    }
  }

  // A redraw replaces every row at once and follows the newest row again. Lines waiting for a frame are dropped, since
  // the redraw holds them, and so is anything waiting to be read aloud, since a redraw is never read.
  private redraw(lines: readonly LogLine[], tail: string | null): void {
    this.cancelFrame()
    this.waiting = []
    this.waitingTail = undefined
    this.toAnnounce = []
    this.noticeToAnnounce = null
    this.rows().nativeElement.replaceChildren(this.buildRows(lines))
    this.pinned = true
    this.setTail(tail)
    this.setNotice(null)
    this.followNewest()
  }

  /*
   * Appends wait for the next animation frame, so a busy stream changes the page once a frame rather than once a line.
   * A browser runs no frames for a tab in the background, so the waiting lines are cut back to the newest the view can
   * hold whenever they reach twice that, which keeps a tab left behind for hours from growing without end.
   */
  private queue(lines: readonly LogLine[], tail: string | null): void {
    for (const line of lines) {
      this.waiting.push(line)
    }
    if (this.waiting.length >= MAX_ROWS * 2) {
      this.waiting = this.waiting.slice(-MAX_ROWS)
    }
    this.waitingTail = tail
    this.frame ??= requestAnimationFrame(() => this.flush())
  }

  private flush(): void {
    this.frame = null
    const lines = this.waiting
    this.waiting = []
    this.appendRows(lines)
    if (this.waitingTail !== undefined) {
      this.setTail(this.waitingTail)
      this.waitingTail = undefined
    }
    this.announce()
    this.followNewest()
  }

  private cancelFrame(): void {
    if (this.frame !== null) {
      cancelAnimationFrame(this.frame)
      this.frame = null
    }
  }

  // A row for each of the newest `MAX_ROWS` lines, so a batch longer than the view shows builds only the rows it keeps.
  private buildRows(lines: readonly LogLine[]): DocumentFragment {
    const kept = lines.length > MAX_ROWS
      ? lines.slice(-MAX_ROWS)
      : lines
    const fragment = document.createDocumentFragment()
    for (const line of kept) {
      fragment.append(this.buildRow(line))
    }
    return fragment
  }

  /*
   * A row for each line after the last, and the oldest rows dropped past the most the view shows. A reader scrolled up
   * keeps the rows they are reading where they are. A browser that anchors scrolling does that itself. Elsewhere the
   * view reads the scroll position and the height of the rows it drops before it changes anything, while layout is
   * usually still clean in the frame, and sets the position once after: box edges are exact to a fraction of a pixel
   * where `scrollHeight` is rounded, and a position read after the change would already be pulled into the shorter log.
   */
  private appendRows(lines: readonly LogLine[]): void {
    const rows = this.rows().nativeElement
    const added = this.buildRows(lines)
    const excess = rows.childElementCount + added.childElementCount - MAX_ROWS
    if (excess <= 0) {
      rows.append(added)
      return
    }

    const scroller = this.scroller().nativeElement
    const place = !this.pinned && !this.anchorsScrolling
      ? {
          dropped: heightOfOldestRows(rows, excess),
          top: scroller.scrollTop,
        }
      : null

    const oldest = document.createRange()
    oldest.setStart(rows, 0)
    oldest.setEnd(rows, excess)
    oldest.deleteContents()
    rows.append(added)

    if (place !== null) {
      scroller.scrollTop = place.top - place.dropped
    }
  }

  // The partial line is one row after the last, drawn again whenever it changes.
  private setTail(tail: string | null): void {
    const text = tail ?? ''
    if (text === this.tail) {
      return
    }
    this.tail = text
    const partial = this.partial().nativeElement
    const segments = renderLogLine(text)
    partial.replaceChildren()
    this.fillRow(partial, segments)
    partial.hidden = segments.length === 0
  }

  private setNotice(text: string | null): void {
    const notice = this.notice().nativeElement
    notice.textContent = text
    notice.hidden = text === null
  }

  private buildRow(line: LogLine): HTMLElement {
    let segments = renderedLines.get(line)
    if (segments === undefined) {
      segments = renderLogLine(line.text)
      renderedLines.set(line, segments)
    }
    const row = document.createElement('div')
    row.className = 'log-view-row'
    this.fillRow(row, segments)
    return row
  }

  /*
   * A row is built from text nodes and elements alone, never from markup, so nothing a line holds can become an
   * element. A link's address is one the renderer matched as http or https, and every run of one address goes in one
   * link.
   */
  private fillRow(row: HTMLElement, segments: readonly LogSegment[]): void {
    let anchor: { element: HTMLAnchorElement, link: LogLink } | null = null
    for (const segment of segments) {
      const node = this.styledNode(segment)
      if (segment.link === null) {
        anchor = null
        row.append(node)
        continue
      }
      if (anchor === null || anchor.link !== segment.link) {
        anchor = {
          element: createLink(segment.link.href),
          link: segment.link,
        }
        row.append(anchor.element)
      }
      anchor.element.append(node)
    }
  }

  private styledNode(segment: LogSegment): Node {
    let properties = this.styleProperties.get(segment.style)
    if (properties === undefined) {
      properties = styleProperties(segment.style, this.lighting, this.colors().background)
      this.styleProperties.set(segment.style, properties)
    }
    if (properties === null) {
      return document.createTextNode(segment.text)
    }
    const span = document.createElement('span')
    Object.assign(span.style, properties)
    span.textContent = segment.text
    return span
  }

  /*
   * The reader's scrolling decides whether the view follows the newest row: stopping within the tolerance of the end
   * follows it, and stopping anywhere else stays there. The view's own scrolling leaves that as it was, since it goes
   * to the end only while following and keeps a reader's distance from the end when it trims. A view under
   * `display: none` has no height and reads as scrolled to the top, which no reader chose, so it is left alone.
   */
  private readScroll(): void {
    const scroller = this.scroller().nativeElement
    if (scroller.clientHeight === 0) {
      return
    }
    this.pinned = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= PIN_TOLERANCE
  }

  private followNewest(): void {
    if (this.pinned) {
      const scroller = this.scroller().nativeElement
      scroller.scrollTop = scroller.scrollHeight
    }
  }

  // Keeps the lines to read aloud from a live append, one past the limit at most, which is enough to know it was passed.
  private hear(lines: readonly LogLine[]): void {
    if (!this.exposed()) {
      return
    }
    for (const line of lines) {
      if (this.toAnnounce.length > MAX_LINES_ANNOUNCED) {
        return
      }
      const text = toPlainLogText(line.text)
      if (text !== '') {
        this.toAnnounce.push(text)
      }
    }
  }

  /*
   * The notice is read after the lines waiting for the frame, and apart from their limit. The last lines before a drop
   * often land just ahead of it, and read on their own a frame later they would replace it in the announcer before a
   * screen reader got to it. With no frame waiting, it is read at once.
   */
  private hearNotice(text: string): void {
    if (!this.exposed()) {
      return
    }
    this.noticeToAnnounce = text
    if (this.frame === null) {
      this.announce()
    }
  }

  // Each batch is a new element in the announcer, so a screen reader reads it even when its text repeats the last one.
  private announce(): void {
    if (this.toAnnounce.length === 0 && this.noticeToAnnounce === null) {
      return
    }
    const lines = this.toAnnounce.slice(0, MAX_LINES_ANNOUNCED)
    if (this.toAnnounce.length > MAX_LINES_ANNOUNCED) {
      lines.push(this.$translate.instant('logs.too_much_output'))
    }
    if (this.noticeToAnnounce !== null) {
      lines.push(this.noticeToAnnounce)
    }
    this.toAnnounce = []
    this.noticeToAnnounce = null
    const batch = document.createElement('div')
    batch.textContent = lines.join('\n')
    this.announcer().nativeElement.replaceChildren(batch)
  }
}

// The height of the oldest rows: from the top of the rows to the top of the first row after them, which is the bottom
// of the rows when every row goes.
function heightOfOldestRows(rows: HTMLElement, count: number): number {
  const box = rows.getBoundingClientRect()
  const next = rows.children.item(count)
  const end = next === null
    ? box.bottom
    : next.getBoundingClientRect().top
  return end - box.top
}

// A link opens in a new tab with no way back to this page, as a terminal's link did, and is no tab stop of its own.
function createLink(href: string): HTMLAnchorElement {
  const anchor = document.createElement('a')
  anchor.href = href
  anchor.target = '_blank'
  anchor.rel = 'noopener'
  anchor.tabIndex = -1
  return anchor
}

// The inline style a run is drawn in, or null for plain text. Every value is one the palette worked out or a fixed
// keyword, never log text.
function styleProperties(style: LogStyle, lighting: LogLighting, behind: string): Partial<CSSStyleDeclaration> | null {
  const { background, color } = runColors(style, lighting, behind)
  const lines = [
    style.underline && 'underline',
    style.strike && 'line-through',
    style.overline && 'overline',
  ].filter(line => line !== false)
  const properties: Partial<CSSStyleDeclaration> = {
    ...(color !== null && { color }),
    ...(background !== null && { backgroundColor: background }),
    ...(style.bold && { fontWeight: 'bold' }),
    ...(style.italic && { fontStyle: 'italic' }),
    ...(lines.length > 0 && {
      textDecorationLine: lines.join(' '),
    }),
  }
  return Object.keys(properties).length > 0
    ? properties
    : null
}
