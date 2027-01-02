import type { LogLine } from '@/app/core/utilities/log-lines'
import type { LogUpdate } from '@/app/core/utilities/log.service'
import type { FakeSettings } from '@/testing'
import type { ComponentFixture } from '@angular/core/testing'

import { TestBed } from '@angular/core/testing'
import { Subject } from 'rxjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LogViewComponent, MAX_ROWS } from '@/app/core/components/log-view/log-view.component'
import { LogService } from '@/app/core/utilities/log.service'
import { makeSettings, resizeObserved } from '@/testing'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

/**
 * The log view draws what the log service sends it: whole redraws, appends a frame at a time, the partial line and
 * notices. jsdom has no layout, so each view here is given one of its own: every shown row is 20px tall for each line
 * its text wraps to, the rows sit one after another in a box 200px high, and the box and the rows report where they are
 * as a browser would. jsdom answers that it anchors scrolling, so a view leaves a reader's place to it unless the test
 * turns anchoring off.
 *
 * ⚠️ Colors are written with real ESC bytes, as \u001B: a bare `[31m` is ordinary text.
 */
describe('the log view', () => {
  const ROW_HEIGHT = 20
  const BOX_HEIGHT = 200

  // The characters a row holds before it wraps onto another line.
  const COLUMNS = 80

  let updates: Subject<LogUpdate>
  let settings: FakeSettings
  let fixture: ComponentFixture<LogViewComponent>
  let scroller: HTMLElement
  let shown: boolean

  /**
   * Build a view.
   * @param options - how to set it up
   * @param options.exposed - whether the host shows the log to assistive technology
   * @param options.lighting - the terminal lighting
   * @param options.realColors - whether the settings give the real dark colors, and not the named ones of the fake
   * @param options.widget - whether the host says that the view is in a widget
   */
  async function open(options: { exposed?: boolean, lighting?: 'dark' | 'light', realColors?: boolean, widget?: boolean } = {}) {
    TestBed.resetTestingModule()
    updates = new Subject()
    settings = makeSettings(options.lighting === 'light'
      ? {
          actualLightingMode: 'light',
          env: {
            terminal: { lightingMode: 'light' },
          } as any,
        }
      : {})

    TestBed.configureTestingModule({
      imports: [LogViewComponent],
      providers: [
        provideTestTranslate(),
        provideFakes({ settings }),
        {
          provide: LogService,
          useValue: { updates },
        },
      ],
    })

    if (options.realColors) {
      settings.getLogViewColors = vi.fn((isWidget = false) => ({
        background: isWidget ? '#2b2b2b' : '#000000',
        foreground: '#ffffff',
        selection: 'rgba(255, 255, 255, 0.3)',
      }))
    }

    fixture = TestBed.createComponent(LogViewComponent)
    if (options.exposed === false) {
      fixture.componentRef.setInput('exposed', false)
    }
    if (options.widget) {
      fixture.componentRef.setInput('widget', true)
    }
    scroller = fixture.nativeElement.querySelector('.log-view-scroller')
    giveScrollerAHeight()
    fixture.detectChanges()
    await fixture.whenStable()
  }

  /*
   * The shown rows sit one after another, and the box scrolls through them as a browser's would, held to its range: a
   * browser pulls the position back into range as soon as the rows get shorter under it, so it is held there on every
   * read too. Each element's box is the box around the shown rows it holds, measured from the top of the scrolled box
   * as a browser measures from the top of the window.
   */
  function giveScrollerAHeight() {
    let top = 0
    shown = true
    const height = () => Math.max(BOX_HEIGHT, shownRows().reduce((sum, row) => sum + rowHeight(row), 0))
    const inRange = (value: number) => Math.max(0, Math.min(value, height() - BOX_HEIGHT))
    Object.defineProperty(scroller, 'clientHeight', {
      configurable: true,
      get: () => (shown ? BOX_HEIGHT : 0),
    })
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, get: height })
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => inRange(top),
      set: (value: number) => {
        top = inRange(value)
      },
    })
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      let offset = -scroller.scrollTop
      let box: { bottom: number, top: number } | null = null
      for (const row of shownRows()) {
        if (this.contains(row)) {
          box ??= { bottom: offset, top: offset }
          box.bottom = offset + rowHeight(row)
        }
        offset += rowHeight(row)
      }
      box ??= { bottom: offset, top: offset }
      return DOMRect.fromRect({
        height: box.bottom - box.top,
        width: 0,
        x: 0,
        y: box.top,
      })
    })
  }

  function shownRows(): HTMLElement[] {
    return [
      ...scroller.querySelectorAll<HTMLElement>('.log-view-row'),
    ].filter(row => !row.hidden)
  }

  // A row takes a line for every `COLUMNS` characters it holds, and a blank row still takes one.
  function rowHeight(row: HTMLElement): number {
    return ROW_HEIGHT * Math.max(1, Math.ceil(row.textContent!.length / COLUMNS))
  }

  /** Turn the browser's own scroll anchoring off, so the view keeps a reader's place itself. Call it before `open`. */
  function withoutScrollAnchoring() {
    vi.spyOn(CSS, 'supports').mockReturnValue(false)
  }

  /** The scroll position at the end of the rows. */
  function end(): number {
    return scroller.scrollHeight - BOX_HEIGHT
  }

  /** The reader scrolls to a position. */
  function scrollTo(top: number) {
    scroller.scrollTop = top
    scroller.dispatchEvent(new Event('scroll'))
  }

  function line(text: string): LogLine {
    return { after: null, source: null, text }
  }

  function lines(count: number, from = 0): LogLine[] {
    return Array.from({ length: count }, (_, index) => line(`line ${from + index}`))
  }

  /** Lines long enough that each row wraps onto a second line. */
  function wrappedLines(count: number, from = 0): LogLine[] {
    return Array.from({ length: count }, (_, index) => line(`${'x'.repeat(COLUMNS)} ${from + index}`))
  }

  function redraw(drawn: LogLine[], tail: string | null = null) {
    updates.next({ kind: 'redraw', lines: drawn, tail })
  }

  /** Lines from the tail of the log that a connection opens with, which are never read aloud. */
  function append(appended: LogLine[], tail: string | null = null) {
    updates.next({
      kind: 'append',
      lines: appended,
      live: false,
      tail,
    })
  }

  /** Lines new to the log, which arrive once the server has sent that tail. */
  function appendLive(appended: LogLine[], tail: string | null = null) {
    updates.next({
      kind: 'append',
      lines: appended,
      live: true,
      tail,
    })
  }

  function notice(text = 'logs.disconnected') {
    updates.next({ kind: 'notice', text })
  }

  /** The inline style of the first styled run of a line, drawn on its own. */
  function runStyle(text: string): CSSStyleDeclaration {
    redraw([
      line(text),
    ])
    return scroller.querySelector<HTMLElement>('.log-view-rows span')!.style
  }

  /** How bright an `rgb()` color is, from 0 (black) to 1 (white), as WCAG works it out. */
  function luminance(color: string): number {
    const [red, green, blue] = color.match(/\d+/g)!.map(Number)
    const linear = [red, green, blue].map((channel) => {
      const value = channel / 255
      return value <= 0.04045
        ? value / 12.92
        : ((value + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
  }

  /** The contrast of an `rgb()` color against white, as WCAG reads text on a white page. */
  function contrastOnWhite(color: string): number {
    return 1.05 / (luminance(color) + 0.05)
  }

  /** The contrast of an `rgb()` color against a darker one behind it. */
  function contrastOnDark(color: string, behind: string): number {
    return (luminance(color) + 0.05) / (luminance(behind) + 0.05)
  }

  /** Let the waiting animation frame run. */
  function nextFrame() {
    vi.advanceTimersToNextFrame()
  }

  /** The text of each drawn row, the partial line and notice left out. */
  function rowTexts(): string[] {
    return [
      ...scroller.querySelectorAll<HTMLElement>('.log-view-rows > .log-view-row'),
    ].map(row => row.textContent!)
  }

  function partialRow(): HTMLElement {
    return scroller.querySelectorAll<HTMLElement>(':scope > .log-view-row')[0]
  }

  function noticeRow(): HTMLElement {
    return scroller.querySelectorAll<HTMLElement>(':scope > .log-view-row')[1]
  }

  function announced(): string {
    return (fixture.nativeElement.querySelector('[aria-live]') as HTMLElement).textContent!
  }

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  describe('drawing the log', () => {
    it('draws a row for each of the newest lines of a redraw, up to the most it shows', async () => {
      await open()

      redraw(lines(MAX_ROWS + 50))

      expect(rowTexts()).toHaveLength(MAX_ROWS)
      expect(rowTexts()[0]).toBe('line 50')
      expect(rowTexts().at(-1)).toBe(`line ${MAX_ROWS + 49}`)
    })

    it('draws a line holding markup as its text, and adds no element', async () => {
      await open()

      redraw([
        line('<img src=x onerror=alert(1)>'),
      ])

      const row = scroller.querySelector('.log-view-rows > .log-view-row')!
      expect(row.textContent).toBe('<img src=x onerror=alert(1)>')
      expect(row.childElementCount).toBe(0)
      expect(scroller.querySelector('img')).toBeNull()
    })

    it('draws a colored run in its color, and plain text as text', async () => {
      await open()

      redraw([
        line('\u001B[31mred\u001B[39m plain'),
      ])

      const row = scroller.querySelector('.log-view-rows > .log-view-row')!
      const span = row.querySelector('span')!
      expect(span.textContent).toBe('red')
      expect(span.style.color).toBe('rgb(204, 0, 0)')
      expect(row.lastChild!.nodeType).toBe(Node.TEXT_NODE)
      expect(row.lastChild!.textContent).toBe(' plain')
    })

    it('draws a bold base color in its bright variant', async () => {
      await open()

      redraw([
        line('\u001B[1;31mbold red'),
      ])

      const span = scroller.querySelector('span')!
      expect(span.style.color).toBe('rgb(239, 41, 41)')
      expect(span.style.fontWeight).toBe('bold')
    })

    it('swaps the view\'s own colors for an inverse run with none of its own', async () => {
      await open()

      redraw([
        line('\u001B[7minverse'),
      ])

      const span = scroller.querySelector('span')!
      expect(span.style.color).toBe('var(--log-view-background)')
      expect(span.style.backgroundColor).toBe('var(--log-view-foreground)')
    })

    it('swaps the colors of an inverse run that has its own', async () => {
      await open()

      const style = runStyle('\u001B[31;44;7minverse')

      expect(style.color).toBe('rgb(52, 101, 164)')
      expect(style.backgroundColor).toBe('rgb(204, 0, 0)')
    })

    it.each([
      ['a base color', '\u001B[38;5;4m', 'rgb(52, 101, 164)'],
      ['a color from the cube', '\u001B[38;5;67m', 'rgb(95, 135, 175)'],
      ['a gray', '\u001B[38;5;244m', 'rgb(128, 128, 128)'],
    ])('draws %s from the 256-color palette', async (_name, code, color) => {
      await open()

      expect(runStyle(`${code}text`).color).toBe(color)
    })

    it('keeps hidden text in its place, drawn in no color', async () => {
      await open()

      expect(runStyle('\u001B[8mhidden').color).toBe('transparent')
    })

    it('keeps the fill behind hidden text', async () => {
      await open()

      const style = runStyle('\u001B[8;41mhidden')

      expect(style.color).toBe('transparent')
      expect(style.backgroundColor).toBe('rgb(204, 0, 0)')
    })

    it.each([
      [
        'italic',
        '\u001B[3m',
        'fontStyle',
        'italic',
      ],
      [
        'struck through',
        '\u001B[9m',
        'textDecorationLine',
        'line-through',
      ],
      [
        'overlined',
        '\u001B[53m',
        'textDecorationLine',
        'overline',
      ],
    ] as const)('draws %s text', async (_name, code, property, value) => {
      await open()

      expect(runStyle(`${code}text`)[property]).toBe(value)
    })

    describe('dim text', () => {
      /** A color as the browser writes it back once it is set, which is how a run's inline style reads. */
      function asDrawn(color: string): string {
        const probe = document.createElement('span')
        probe.style.color = color
        return probe.style.color
      }

      // A terminal draws dim text at half its color and leaves a fill behind it as it is.
      it.each([
        [
          'plain',
          '\u001B[2m',
          'color-mix(in srgb, var(--log-view-foreground) 50%, transparent)',
          '',
        ],
        [
          'colored',
          '\u001B[2;31m',
          'color-mix(in srgb, rgb(204, 0, 0) 50%, transparent)',
          '',
        ],
        [
          'inverse',
          '\u001B[2;7m',
          'color-mix(in srgb, var(--log-view-background) 50%, transparent)',
          'var(--log-view-foreground)',
        ],
        [
          'on a fill',
          '\u001B[2;41m',
          'color-mix(in srgb, var(--log-view-foreground) 50%, transparent)',
          'rgb(204, 0, 0)',
        ],
        [
          'hidden',
          '\u001B[2;8m',
          'transparent',
          '',
        ],
      ])('draws %s dim text at half its color', async (_name, code, color, fill) => {
        await open()

        const style = runStyle(`${code}dim`)

        // A value the browser could not read would come back empty from the run and from the probe alike.
        expect(style.color).not.toBe('')
        expect(style.color).toBe(asDrawn(color))
        expect(style.backgroundColor).toBe(fill)
        expect(style.opacity).toBe('')
      })
    })

    it('holds a color to a readable contrast on a light page', async () => {
      // Homebridge writes its timestamps in white, which a terminal drew as it was, all but invisible on white.
      await open({ lighting: 'light' })

      redraw([
        line('\u001B[37m[12/1/2026, 10:05:09 PM]'),
      ])

      expect(contrastOnWhite(scroller.querySelector('span')!.style.color)).toBeGreaterThanOrEqual(4.5)
    })

    it('holds a color to the floor on the light page and keeps it as given on a fill, when both meet in one redraw', async () => {
      // Each case keeps colors of its own, so whichever comes first cannot decide the color for the other.
      await open({ lighting: 'light' })

      redraw([
        line('\u001B[97mbare'),
        line('\u001B[97;41mon red'),
      ])

      const [bare, filled] = [
        ...scroller.querySelectorAll<HTMLElement>('.log-view-rows span'),
      ].map(span => span.style)
      expect(contrastOnWhite(bare.color)).toBeGreaterThanOrEqual(4.5)
      expect(filled.color).toBe('rgb(238, 238, 236)')
      expect(filled.backgroundColor).toBe('rgb(204, 0, 0)')
    })

    it('keeps the color of text on a fill of its own on a light page, where it is read against the fill', async () => {
      // Held to the floor against white, white text on red would all but vanish into the red.
      await open({ lighting: 'light' })

      const style = runStyle('\u001B[97;41mwhite on red')

      expect(style.color).toBe('rgb(238, 238, 236)')
      expect(style.backgroundColor).toBe('rgb(204, 0, 0)')
    })

    it('keeps a fill as given on a light page, however faint it reads on white', async () => {
      await open({ lighting: 'light' })

      expect(runStyle('\u001B[30;47mon white').backgroundColor).toBe('rgb(211, 215, 207)')
    })

    it('keeps the color of inverse text on a light page, drawn on the view\'s own text color', async () => {
      await open({ lighting: 'light' })

      const style = runStyle('\u001B[44;7mblue')

      expect(style.color).toBe('rgb(52, 101, 164)')
      expect(style.backgroundColor).toBe('var(--log-view-foreground)')
    })

    /*
     * On a dark background some standard colors of a terminal are hard to read: red has 3.6:1 on the black log page
     * and 2.4:1 on the dark box of the log widget. The view draws those in a lighter shade, the one a dark terminal
     * draws. The other tests of this file use the fake's named colors, which are no color to measure against, so
     * there a color stays as it is given.
     */
    describe('colored text on a dark background', () => {
      // The 16 standard colors of a terminal, each as the code that sets it
      const STANDARD = [
        30,
        31,
        32,
        33,
        34,
        35,
        36,
        37,
        90,
        91,
        92,
        93,
        94,
        95,
        96,
        97,
      ]

      async function draw(text: string[], widget: boolean): Promise<CSSStyleDeclaration[]> {
        await open({ realColors: true, widget })
        redraw(text.map(line))
        return [
          ...scroller.querySelectorAll<HTMLElement>('.log-view-rows span'),
        ].map(span => span.style)
      }

      /** A color at half its strength, as the browser writes it back once it is set. */
      function dimmed(color: string): string {
        const probe = document.createElement('span')
        probe.style.color = `color-mix(in srgb, ${color} 50%, transparent)`
        return probe.style.color
      }

      it.each([
        ['the black log page', false, 'rgb(0, 0, 0)'],
        ['the dark box of a widget', true, 'rgb(43, 43, 43)'],
      ] as const)('draws every standard color so that it can be read on %s', async (_where, widget, behind) => {
        const drawn = await draw(STANDARD.map(code => `\u001B[${code}mcolor ${code}`), widget)

        expect(drawn).toHaveLength(16)
        expect(drawn.map(style => style.color).filter(color => contrastOnDark(color, behind) < 4.5)).toEqual([])
      })

      it.each([
        [
          'the black log page',
          false,
          'rgb(219, 70, 70)',
          'rgb(118, 120, 117)',
          'rgb(6, 152, 154)',
        ],
        [
          'the dark box of a widget',
          true,
          'rgb(230, 121, 121)',
          'rgb(145, 147, 144)',
          'rgb(31, 163, 165)',
        ],
      ] as const)('draws an error, a debug line and a plugin name on %s in the shades of a dark terminal', async (_where, widget, red, gray, cyan) => {
        // Homebridge writes an error in red, a debug line in gray and the name of a plugin in cyan
        const [error, debug, name] = await draw(['\u001B[31merror', '\u001B[90mdebug', '\u001B[36m[Plugin]'], widget)

        expect(error.color).toBe(red)
        expect(debug.color).toBe(gray)
        expect(name.color).toBe(cyan)
      })

      it('leaves a color that can be read as it is', async () => {
        const [yellow, white] = await draw(['\u001B[33mwarning', '\u001B[37m[12/1/2026, 10:05:09 PM]'], true)

        expect(yellow.color).toBe('rgb(196, 160, 0)')
        expect(white.color).toBe('rgb(211, 215, 207)')
      })

      it('draws a color of the 256 and a color given by its channels so that it can be read', async () => {
        const drawn = await draw(['\u001B[38;5;52mdark red', '\u001B[38;2;120;0;0mdark red too'], true)

        expect(drawn.map(style => style.color).filter(color => contrastOnDark(color, 'rgb(43, 43, 43)') < 4.5)).toEqual([])
      })

      it('keeps the color of text on a fill of its own, where it is read against the fill', async () => {
        const [filled] = await draw(['\u001B[31;47mred on white'], true)

        expect(filled.color).toBe('rgb(204, 0, 0)')
        expect(filled.backgroundColor).toBe('rgb(211, 215, 207)')
      })

      it('asks half the contrast of dim text, as a terminal does, so that it still looks dim', async () => {
        const [red, gray] = await draw(['\u001B[2;31mdim red', '\u001B[2;90mdim gray'], true)

        // Red has 2.4:1 in a widget, which is enough for dim text. The gray has 1.9:1 and goes one step lighter
        expect(red.color).toBe(dimmed('rgb(204, 0, 0)'))
        expect(gray.color).toBe(dimmed('rgb(102, 104, 101)'))
      })

      it('does not take the dim shade for text that is not dim, when both meet in one redraw', async () => {
        const [dim, plain] = await draw(['\u001B[2;90mdim gray', '\u001B[90mgray'], true)

        expect(dim.color).toBe(dimmed('rgb(102, 104, 101)'))
        expect(plain.color).toBe('rgb(145, 147, 144)')
      })
    })

    it('links an http address to open in a new tab, with no tab stop of its own', async () => {
      await open()

      redraw([
        line('See https://homebridge.io/w/Basic-Troubleshooting.'),
      ])

      const link = scroller.querySelector('a')!
      expect(link.getAttribute('href')).toBe('https://homebridge.io/w/Basic-Troubleshooting')
      expect(link.textContent).toBe('https://homebridge.io/w/Basic-Troubleshooting')
      expect(link.target).toBe('_blank')
      expect(link.rel).toBe('noopener')
      expect(link.getAttribute('tabindex')).toBe('-1')
    })

    it('links an address that changes color part way in one link', async () => {
      await open()

      redraw([
        line('See https://homebridge.io/\u001B[31mw/Basic-Troubleshooting'),
      ])

      const links = scroller.querySelectorAll('a')
      expect(links).toHaveLength(1)
      expect(links[0].textContent).toBe('https://homebridge.io/w/Basic-Troubleshooting')
      expect(links[0].querySelector('span')!.textContent).toBe('w/Basic-Troubleshooting')
    })

    it('links nothing but http and https addresses', async () => {
      await open()

      redraw([
        line('javascript:alert(1) and ftp://example.com'),
      ])

      expect(scroller.querySelector('a')).toBeNull()
    })

    it('shows the partial line after the last row, and draws it again as it grows', async () => {
      await open()

      redraw([
        line('whole'),
      ], 'half of a li')
      expect(partialRow().hidden).toBe(false)
      expect(partialRow().textContent).toBe('half of a li')

      append([], 'half of a line, still')
      nextFrame()
      expect(partialRow().textContent).toBe('half of a line, still')

      append([
        line('half of a line, still going'),
      ], '')
      nextFrame()
      expect(partialRow().hidden).toBe(true)
      expect(rowTexts()).toEqual(['whole', 'half of a line, still going'])
    })

    it('shows a notice until the next redraw', async () => {
      await open()
      redraw([
        line('one'),
      ])

      notice()
      expect(noticeRow().hidden).toBe(false)
      expect(noticeRow().textContent).toBe('logs.disconnected')

      redraw([])
      expect(noticeRow().hidden).toBe(true)
    })

    it('draws the appends that arrive before a frame together, in that frame', async () => {
      await open()
      redraw([])

      append([
        line('one'),
      ])
      append([
        line('two'),
      ])
      expect(rowTexts()).toEqual([])

      nextFrame()
      expect(rowTexts()).toEqual(['one', 'two'])
    })

    it('never holds more rows than it shows, dropping the oldest', async () => {
      await open()
      redraw(lines(MAX_ROWS))

      append(lines(5, MAX_ROWS))
      nextFrame()

      expect(rowTexts()).toHaveLength(MAX_ROWS)
      expect(rowTexts()[0]).toBe('line 5')
      expect(rowTexts().at(-1)).toBe(`line ${MAX_ROWS + 4}`)

      // Each trim counts exactly what it took, or the view would hold one row fewer with every batch.
      append(lines(5, MAX_ROWS + 5))
      nextFrame()

      expect(rowTexts()).toHaveLength(MAX_ROWS)
      expect(rowTexts()[0]).toBe('line 10')
    })

    it('draws only the newest rows of a batch longer than it shows', async () => {
      await open()
      redraw(lines(10))

      append(lines(MAX_ROWS + 5, 10))
      nextFrame()

      expect(rowTexts()).toHaveLength(MAX_ROWS)
      expect(rowTexts()[0]).toBe('line 15')
    })

    it('keeps no more lines waiting than it can show while no frame runs, as for a tab in the background', async () => {
      await open()
      redraw([])

      // The bound holds after every append, not only after the last.
      let most = 0
      for (let index = 0; index < 3 * MAX_ROWS; index += 1) {
        append([
          line(`line ${index}`),
        ])
        most = Math.max(most, (fixture.componentInstance as any).waiting.length)
      }
      expect(most).toBeLessThan(2 * MAX_ROWS)

      nextFrame()
      expect(rowTexts()).toHaveLength(MAX_ROWS)
      expect(rowTexts().at(-1)).toBe(`line ${3 * MAX_ROWS - 1}`)
    })

    it('leaves out the appends still waiting for a frame when a redraw comes, since the redraw holds them', async () => {
      await open()
      redraw([])
      append([
        line('one'),
      ])

      redraw([
        line('one'),
        line('two'),
      ])
      append([
        line('three'),
      ])
      nextFrame()

      expect(rowTexts()).toEqual(['one', 'two', 'three'])
    })
  })

  describe('following the newest row', () => {
    it('follows the newest row after a redraw and after each batch', async () => {
      await open()

      redraw(lines(50))
      expect(scroller.scrollTop).toBe(end())

      append(lines(5, 50))
      nextFrame()
      expect(scroller.scrollTop).toBe(end())
    })

    it('stays where a reader scrolled up to as lines arrive', async () => {
      await open()
      redraw(lines(50))

      scrollTo(100)
      append(lines(5, 50))
      nextFrame()

      expect(scroller.scrollTop).toBe(100)
    })

    it('counts a reader within 2px of the end as following', async () => {
      await open()
      redraw(lines(50))

      scrollTo(end() - 2)
      append(lines(5, 50))
      nextFrame()
      expect(scroller.scrollTop).toBe(end())

      scrollTo(end() - 3)
      append(lines(5, 55))
      nextFrame()
      expect(scroller.scrollTop).toBe(end() - 3 - 5 * ROW_HEIGHT)
    })

    it('keeps the rows a scrolled-up reader is reading in place as the oldest rows go', async () => {
      // A browser without scroll anchoring would slide the text up under the reader by the height removed.
      withoutScrollAnchoring()
      await open()
      redraw(lines(MAX_ROWS))

      scrollTo(4000)
      append(lines(10, MAX_ROWS))
      nextFrame()

      expect(scroller.scrollTop).toBe(4000 - 10 * ROW_HEIGHT)
    })

    it('keeps a scrolled-up reader\'s rows in place when the rows that go are taller than the rows that come', async () => {
      // The log gets shorter, so a position read once the rows had changed would already be pulled back into range.
      withoutScrollAnchoring()
      await open()
      redraw(wrappedLines(MAX_ROWS))

      scrollTo(end() - 10)
      const before = scroller.scrollTop
      append(lines(5, MAX_ROWS))
      nextFrame()

      expect(scroller.scrollTop).toBe(before - 5 * 2 * ROW_HEIGHT)
    })

    it('puts a scrolled-up reader at the oldest new row when a batch replaces every row', async () => {
      // Every row the reader could see is gone, so the place to keep is where the old rows ended.
      withoutScrollAnchoring()
      await open()
      redraw(lines(MAX_ROWS))

      scrollTo(4000)
      append(lines(MAX_ROWS, MAX_ROWS))
      nextFrame()

      expect(rowTexts()[0]).toBe(`line ${MAX_ROWS}`)
      expect(scroller.scrollTop).toBe(0)
    })

    it('leaves holding a reader\'s place to a browser that anchors scrolling itself', async () => {
      // Taking the height off as well would move the reader twice as far as the rows went.
      await open()
      redraw(lines(MAX_ROWS))

      scrollTo(4000)
      append(lines(10, MAX_ROWS))
      nextFrame()

      expect(scroller.scrollTop).toBe(4000)
    })

    it('follows the newest row when its box changes size, as when the search bar opens above it', async () => {
      await open()
      redraw(lines(50))

      Object.defineProperty(scroller, 'clientHeight', {
        configurable: true,
        get: () => BOX_HEIGHT - 50,
      })
      scroller.scrollTop = 0
      resizeObserved(scroller)

      expect(scroller.scrollTop).toBe(end())
    })

    it('follows the newest row again when shown after display: none', async () => {
      // A box under `display: none` has no height and comes back scrolled to the top.
      await open()
      redraw(lines(50))

      shown = false
      scroller.scrollTop = 0
      scroller.dispatchEvent(new Event('scroll'))
      shown = true
      resizeObserved(scroller)

      expect(scroller.scrollTop).toBe(end())
    })

    it('leaves a scrolled-up reader where they are when its box changes size', async () => {
      await open()
      redraw(lines(50))
      scrollTo(100)

      resizeObserved(scroller)

      expect(scroller.scrollTop).toBe(100)
    })

    it('follows the newest row again after a redraw', async () => {
      await open()
      redraw(lines(50))
      scrollTo(100)

      redraw(lines(60))

      expect(scroller.scrollTop).toBe(end())
    })
  })

  describe('what a screen reader hears', () => {
    it('reads the rows as a region that is not live, and announces from an element of its own', async () => {
      await open()

      expect(scroller.getAttribute('role')).toBe('region')
      expect(scroller.hasAttribute('aria-live')).toBe(false)
      const announcer = fixture.nativeElement.querySelector('[aria-live]') as HTMLElement
      expect(announcer.getAttribute('aria-live')).toBe('polite')
      expect(scroller.contains(announcer)).toBe(false)
    })

    it('never reads the tail of the log that a connection opens with, however slowly it arrives', async () => {
      await open()
      redraw([])

      append(lines(5))
      nextFrame()
      vi.advanceTimersByTime(5000)
      append(lines(5, 5))
      nextFrame()

      expect(announced()).toBe('')
    })

    it('reads each line that is new to the log, as its row shows it', async () => {
      await open()
      redraw([])

      appendLive([
        line('\u001B[36m[Kitchen]\u001B[39m Turned on.'),
        line('frame=1\rframe=2'),
      ])
      nextFrame()

      expect(announced()).toBe('[Kitchen] Turned on.\nframe=2')
    })

    it('reads at most 20 lines of a batch, then says there is too much to read', async () => {
      await open()
      redraw([])

      appendLive(lines(25))
      nextFrame()

      const read = announced().split('\n')
      expect(read).toHaveLength(21)
      expect(read[19]).toBe('line 19')
      expect(read[20]).toBe('logs.too_much_output')
    })

    it('reads a batch of exactly 20 lines whole, with no sentence after it', async () => {
      await open()
      redraw([])

      appendLive(lines(20))
      nextFrame()

      const read = announced().split('\n')
      expect(read).toHaveLength(20)
      expect(read.at(-1)).toBe('line 19')
    })

    it('never reads a redraw', async () => {
      await open()
      redraw([])

      redraw(lines(5))
      nextFrame()

      expect(announced()).toBe('')
    })

    it('drops the lines it was about to read when a redraw comes first', async () => {
      await open()
      redraw([])
      appendLive([
        line('before the redraw'),
      ])
      notice()

      redraw([])
      appendLive([
        line('after the redraw'),
      ])
      nextFrame()

      expect(announced()).toBe('after the redraw')
    })

    it('never reads the partial line', async () => {
      await open()
      redraw([])

      appendLive([], 'half of a li')
      nextFrame()

      expect(announced()).toBe('')
    })

    it('reads nothing while its host hides it', async () => {
      await open({ exposed: false })
      redraw([])

      appendLive([
        line('one'),
      ])
      notice()
      nextFrame()

      expect(announced()).toBe('')
    })

    it('reads the notice that the connection dropped at once', async () => {
      await open()
      redraw([])

      notice()

      expect(announced()).toBe('logs.disconnected')
    })

    it('reads the notice after the lines waiting for the frame, past the limit on lines', async () => {
      // The last lines before a drop land just ahead of it, and read a frame later on their own they would replace it.
      await open()
      redraw([])

      appendLive(lines(25))
      notice()
      expect(announced()).toBe('')
      nextFrame()

      const read = announced().split('\n')
      expect(read).toHaveLength(22)
      expect(read[19]).toBe('line 19')
      expect(read[20]).toBe('logs.too_much_output')
      expect(read[21]).toBe('logs.disconnected')
    })
  })

  describe('focus', () => {
    it('is a named tab stop while its host shows it', async () => {
      // Safari does not focus a scroller by itself, so without this the keyboard cannot scroll the log.
      await open()

      expect(scroller.getAttribute('tabindex')).toBe('0')
      expect(scroller.getAttribute('aria-label')).toBe('menu.linux.label_logs')
    })

    it('is no tab stop and has no name while its host hides it', async () => {
      await open({ exposed: false })

      expect(scroller.hasAttribute('tabindex')).toBe(false)
      expect(scroller.hasAttribute('aria-label')).toBe(false)
    })
  })

  describe('the look', () => {
    it('shows the log in the font from the terminal settings', async () => {
      await open()
      const host = fixture.nativeElement as HTMLElement

      expect(settings.getTerminalFont).toHaveBeenCalled()
      expect(host.style.fontSize).toBe('13px')
      expect(host.style.lineHeight).toBe('1.2')
    })

    it.each(['dark', 'light'] as const)('draws its %s text in the colors from the terminal settings', async (lighting) => {
      await open({ lighting })
      const host = fixture.nativeElement as HTMLElement

      expect(settings.getLogViewColors).toHaveBeenCalled()
      expect(host.style.getPropertyValue('--log-view-background')).toBe(`var(--test-${lighting}-background)`)
      expect(host.style.getPropertyValue('--log-view-foreground')).toBe(`var(--test-${lighting}-foreground)`)
      expect(host.style.getPropertyValue('--log-view-selection')).toBe(`var(--test-${lighting}-selection)`)
    })

    it.each([
      ['on a page or in a window', false, '#000000'],
      ['in a widget', true, '#2b2b2b'],
    ] as const)('takes the colors for a view %s', async (_where, widget, background) => {
      await open({ realColors: true, widget })
      const host = fixture.nativeElement as HTMLElement

      expect(settings.getLogViewColors).toHaveBeenLastCalledWith(widget)
      expect(host.style.getPropertyValue('--log-view-background')).toBe(background)
    })

    it.each([
      ['dark', 'log-view-dark'],
      ['light', 'log-view-light'],
    ] as const)('marks its %s lighting for the stylesheet', async (lighting, className) => {
      await open({ lighting })

      expect((fixture.nativeElement as HTMLElement).classList).toContain(className)
    })
  })
})
