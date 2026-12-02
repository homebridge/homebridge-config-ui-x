/**
 * Turns one line of the Homebridge log into what its row shows: the text in styled runs, with each http and https
 * address in it marked as a link. The log view draws its rows from these runs, and search, the filtered download and
 * every other reader that wants the log as plain text read it through `toPlainLogText`, so each of them reads exactly
 * the text a row shows.
 *
 * A line holds whatever a plugin or its child process wrote, so the scanner reads every escape and control code by its
 * ECMA-48 class rather than by the few forms Homebridge's own loggers use. Only SGR, the code that sets colors and
 * text attributes, changes what a row looks like. Every other code is dropped, so no code ever reaches a row as text.
 *
 * A carriage return inside a line, as a progress meter writes one, starts the row's text over. The row shows the last
 * part of the line that has text in it, under the colors and attributes the whole line has set by that point.
 */

/** A color a line names: an entry in the 256-color palette, or a truecolor value with each channel from 0 to 255. */
export type LogColor
  = | { readonly index: number, readonly kind: 'palette' }
    | { readonly blue: number, readonly green: number, readonly kind: 'rgb', readonly red: number }

/** How a run of text is drawn. A null color is the view's own default. */
export interface LogStyle {
  readonly background: LogColor | null
  readonly bold: boolean
  readonly dim: boolean
  readonly foreground: LogColor | null
  readonly hidden: boolean
  readonly inverse: boolean
  readonly italic: boolean
  readonly overline: boolean
  readonly strike: boolean
  readonly underline: boolean
}

/** An http or https address in a line's text. Every segment of one address shares one link. */
export interface LogLink {
  readonly href: string
}

/** A run of a row's text, drawn in one style, and the link it belongs to, if any. */
export interface LogSegment {
  readonly link: LogLink | null
  readonly style: LogStyle
  readonly text: string
}

// Every C0 control except tab, DEL, and every C1 control: the codes that open a sequence or that the scanner drops. A
// line without any of them is shown exactly as it was written.
// eslint-disable-next-line no-control-regex
const RE_CONTROL = /[\x00-\x08\x0A-\x1F\x7F-\x9F]/

// A web address as xterm's link add-on finds one (its `strictUrlRegex`), so a row links what a terminal linked: from
// http:// or https:// up to the first space or quote, leaving off a closing bracket or punctuation mark.
const RE_WEB_LINK = /(?:https?|HTTPS?):\/\/[^\s"'!*(){}|\\^<>`]*[^\s"':,.!?{}|\\^~[\]`()<>]/g

const BEL = 0x07
const CARRIAGE_RETURN = 0x0D
const ESC = 0x1B
const DEL = 0x7F
const C1_CSI = 0x9B
const C1_ST = 0x9C
const C1_APC = 0x9F

// What follows ESC to open a control string (OSC, DCS, SOS, PM and APC), and the C1 control that opens each one.
const STRING_OPENERS = new Set([0x5D, 0x50, 0x58, 0x5E, 0x5F])
const STRING_OPENERS_C1 = new Set([0x9D, 0x90, 0x98, 0x9E, C1_APC])

// The codes that name an extended color in the fields after them: foreground, background and underline.
const EXTENDED_COLOR_CODES = new Set([38, 48, 58])

// How many fields the semicolon form of an extended color takes after its code: `5;n`, or `2;r;g;b`.
const EXTENDED_COLOR_FIELDS = new Map([
  [5, 2],
  [2, 4],
])

/** The style of text no code has touched. */
export const PLAIN_LOG_STYLE: LogStyle = Object.freeze({
  background: null,
  bold: false,
  dim: false,
  foreground: null,
  hidden: false,
  inverse: false,
  italic: false,
  overline: false,
  strike: false,
  underline: false,
})

/**
 * A number naming a color, the same for every object that names that color, so colors compare and cache by value: a
 * palette index as it is, a truecolor value after the palette's 256 entries, and the default color as -1.
 * @param color - the color, or null for the default
 */
export function logColorKey(color: LogColor | null): number {
  if (color === null) {
    return -1
  }
  return color.kind === 'palette'
    ? color.index
    : 256 + ((color.red << 16) | (color.green << 8) | color.blue)
}

/**
 * The segments a line's row shows, in order. A line with no text left once its codes are read has none.
 * @param text - the line as it was written, its line ending left off
 */
export function renderLogLine(text: string): readonly LogSegment[] {
  if (text === '') {
    return []
  }
  if (!RE_CONTROL.test(text)) {
    return linkify([
      { style: PLAIN_LOG_STYLE, text },
    ])
  }

  const line = new StyledLine()
  scanLine(text, line)
  return linkify(line.lastPartWithText())
}

/**
 * The text a line's row shows, with every code read and dropped. A text holding several lines, such as a chunk of
 * command output, is read a line at a time, and its lines stay apart.
 * @param text - one line of the log, or a run of lines
 */
export function toPlainLogText(text: string): string {
  if (!RE_CONTROL.test(text)) {
    return text
  }
  return text.split('\n').map(plainLine).join('\n')
}

// What the scanner hands on as it reads a line: visible text, each carriage return, and the parameters of each SGR code.
interface LineSink {
  carriageReturn: () => void
  select: (parameters: string) => void
  text: (text: string) => void
}

function isControl(code: number): boolean {
  return (code < 0x20 && code !== 0x09) || (code >= DEL && code <= C1_APC)
}

function inRange(code: number, low: number, high: number): boolean {
  return code >= low && code <= high
}

/*
 * Reads a line from start to end. Visible text is handed on in runs between codes, and each code is read to its end by
 * its class: a CSI to its final byte, a control string to BEL, ST or the end of the line, an escape to its final
 * character, and any other control on its own.
 */
function scanLine(line: string, sink: LineSink): void {
  let start = 0
  let index = 0
  while (index < line.length) {
    if (!isControl(line.charCodeAt(index))) {
      index += 1
      continue
    }
    if (index > start) {
      sink.text(line.slice(start, index))
    }
    index = readControl(line, index, sink)
    start = index
  }
  if (start < line.length) {
    sink.text(line.slice(start))
  }
}

// Reads the control at `index` and whatever sequence it opens, and returns where the text after it starts.
function readControl(line: string, index: number, sink: LineSink): number {
  const code = line.charCodeAt(index)
  if (code === CARRIAGE_RETURN) {
    sink.carriageReturn()
    return index + 1
  }
  if (code === ESC) {
    return readEscape(line, index + 1, sink)
  }
  if (code === C1_CSI) {
    return readCsi(line, index + 1, sink)
  }
  if (STRING_OPENERS_C1.has(code)) {
    return readString(line, index + 1)
  }
  return index + 1
}

/*
 * The sequence after an ESC. A CSI or a control string is read to its end. An nF escape runs through its intermediate
 * bytes to a final character, and an Fp, Fe or Fs escape is one character. An ESC before anything else is dropped on
 * its own, and the character after it is read as it is.
 */
function readEscape(line: string, index: number, sink: LineSink): number {
  if (index >= line.length) {
    return index
  }
  const code = line.charCodeAt(index)
  if (code === 0x5B) {
    return readCsi(line, index + 1, sink)
  }
  if (STRING_OPENERS.has(code)) {
    return readString(line, index + 1)
  }
  if (inRange(code, 0x20, 0x2F)) {
    let end = index
    while (end < line.length && inRange(line.charCodeAt(end), 0x20, 0x2F)) {
      end += 1
    }
    return end < line.length && inRange(line.charCodeAt(end), 0x30, 0x7E)
      ? end + 1
      : end
  }
  if (inRange(code, 0x30, 0x7E)) {
    return index + 1
  }
  return index
}

/*
 * A CSI: parameter bytes, then intermediate bytes, then one final byte. Only a final `m` with no intermediate bytes
 * and no private marker (`<`, `=`, `>` or `?` first) is SGR. A sequence the line cuts short, or that a byte outside its
 * grammar breaks off, is dropped up to that point.
 */
function readCsi(line: string, index: number, sink: LineSink): number {
  let end = index
  while (end < line.length && inRange(line.charCodeAt(end), 0x30, 0x3F)) {
    end += 1
  }
  const parametersEnd = end
  while (end < line.length && inRange(line.charCodeAt(end), 0x20, 0x2F)) {
    end += 1
  }
  if (end >= line.length || !inRange(line.charCodeAt(end), 0x40, 0x7E)) {
    return end
  }
  if (line.charCodeAt(end) === 0x6D && end === parametersEnd && !inRange(line.charCodeAt(index), 0x3C, 0x3F)) {
    sink.select(line.slice(index, parametersEnd))
  }
  return end + 1
}

// A control string runs to BEL or ST, in its 7-bit or C1 form, or to the end of the line. Any other ESC inside it ends
// the string and opens a sequence of its own.
function readString(line: string, index: number): number {
  for (let end = index; end < line.length; end += 1) {
    const code = line.charCodeAt(end)
    if (code === BEL || code === C1_ST) {
      return end + 1
    }
    if (code === ESC) {
      return line.charCodeAt(end + 1) === 0x5C
        ? end + 2
        : end
    }
  }
  return line.length
}

// The text one line shows: the last of its carriage-return parts with text in it.
function plainLine(line: string): string {
  if (!RE_CONTROL.test(line)) {
    return line
  }
  const parts = ['']
  scanLine(line, {
    carriageReturn: () => parts.push(''),
    select: () => {},
    text: (text) => {
      parts[parts.length - 1] += text
    },
  })
  return parts.findLast(part => part.length > 0) ?? ''
}

// A run of text in one style, before the links in it are found.
interface StyledRun {
  readonly style: LogStyle
  readonly text: string
}

/*
 * Collects a line's runs, split into its carriage-return parts, under the style its SGR codes set. The style carries
 * across the whole line, through every carriage return. A new style object is made only when the codes since the last
 * run have changed what it draws, so codes that change nothing, such as a color set again, leave one run.
 */
class StyledLine implements LineSink {
  private readonly parts: StyledRun[][] = [[]]
  private style = PLAIN_LOG_STYLE
  private next: { -readonly [Key in keyof LogStyle]: LogStyle[Key] } = { ...PLAIN_LOG_STYLE }
  private changed = false

  public carriageReturn(): void {
    this.parts.push([])
  }

  public text(text: string): void {
    if (this.changed) {
      if (!sameStyle(this.next, this.style)) {
        this.style = Object.freeze({ ...this.next })
      }
      this.changed = false
    }
    const runs = this.parts[this.parts.length - 1]
    const last = runs.at(-1)
    if (last?.style === this.style) {
      runs[runs.length - 1] = { style: this.style, text: last.text + text }
      return
    }
    runs.push({ style: this.style, text })
  }

  public select(parameters: string): void {
    const fields = parameters.split(';')
    let index = 0
    while (index < fields.length) {
      const field = fields[index]
      index += 1
      if (field.includes(':')) {
        this.selectSubParameters(field.split(':'))
        continue
      }
      const code = toNumber(field)
      if (!EXTENDED_COLOR_CODES.has(code)) {
        this.selectCode(code)
        continue
      }
      const kind = toNumber(fields[index] ?? '')
      this.setExtendedColor(code, extendedColor(kind, fields.slice(index + 1, index + 4)))
      index += EXTENDED_COLOR_FIELDS.get(kind) ?? 1
    }
  }

  // The runs of the last carriage-return part that has any text in it.
  public lastPartWithText(): readonly StyledRun[] {
    return this.parts.findLast(runs => runs.length > 0) ?? []
  }

  // A field written with colons: an extended color, with or without its colorspace slot, or an underline style.
  private selectSubParameters(parts: readonly string[]): void {
    const code = toNumber(parts[0])
    if (EXTENDED_COLOR_CODES.has(code)) {
      const kind = toNumber(parts[1] ?? '')
      const values = kind === 2 && parts.length > 5
        ? parts.slice(3)
        : parts.slice(2)
      this.setExtendedColor(code, extendedColor(kind, values))
      return
    }
    if (code === 4) {
      this.set('underline', toNumber(parts[1] ?? '') !== 0)
      return
    }
    this.selectCode(code)
  }

  // An underline color (58) is read so its fields are not taken for codes of their own, and is not drawn.
  private setExtendedColor(code: number, color: LogColor | undefined): void {
    if (color === undefined) {
      return
    }
    if (code === 38) {
      this.set('foreground', color)
    } else if (code === 48) {
      this.set('background', color)
    }
  }

  private selectCode(code: number): void {
    if (inRange(code, 30, 37)) {
      this.set('foreground', { index: code - 30, kind: 'palette' })
      return
    }
    if (inRange(code, 90, 97)) {
      this.set('foreground', { index: code - 82, kind: 'palette' })
      return
    }
    if (inRange(code, 40, 47)) {
      this.set('background', { index: code - 40, kind: 'palette' })
      return
    }
    if (inRange(code, 100, 107)) {
      this.set('background', { index: code - 92, kind: 'palette' })
      return
    }
    switch (code) {
      case 0:
        this.next = { ...PLAIN_LOG_STYLE }
        this.changed = true
        return
      case 1:
        this.set('bold', true)
        return
      case 2:
        this.set('dim', true)
        return
      case 3:
        this.set('italic', true)
        return
      case 4:
      case 21:
        this.set('underline', true)
        return
      case 7:
        this.set('inverse', true)
        return
      case 8:
        this.set('hidden', true)
        return
      case 9:
        this.set('strike', true)
        return
      case 22:
        this.set('bold', false)
        this.set('dim', false)
        return
      case 23:
        this.set('italic', false)
        return
      case 24:
        this.set('underline', false)
        return
      case 27:
        this.set('inverse', false)
        return
      case 28:
        this.set('hidden', false)
        return
      case 29:
        this.set('strike', false)
        return
      case 39:
        this.set('foreground', null)
        return
      case 49:
        this.set('background', null)
        return
      case 53:
        this.set('overline', true)
        return
      case 55:
        this.set('overline', false)
    }
  }

  private set<Key extends keyof LogStyle>(key: Key, value: LogStyle[Key]): void {
    this.next[key] = value
    this.changed = true
  }
}

function sameStyle(left: LogStyle, right: LogStyle): boolean {
  return left.bold === right.bold
    && left.dim === right.dim
    && left.hidden === right.hidden
    && left.inverse === right.inverse
    && left.italic === right.italic
    && left.overline === right.overline
    && left.strike === right.strike
    && left.underline === right.underline
    && logColorKey(left.foreground) === logColorKey(right.foreground)
    && logColorKey(left.background) === logColorKey(right.background)
}

// A field as a number, where an empty field is 0, as ECMA-48 reads one.
function toNumber(field: string): number {
  return field === ''
    ? 0
    : Number.parseInt(field, 10)
}

// An extended color from the values after its kind: `5` names a palette entry, and `2` the red, green and blue channels.
function extendedColor(kind: number, values: readonly string[]): LogColor | undefined {
  switch (kind) {
    case 5:
      return paletteColor(values[0])
    case 2:
      return {
        blue: toChannel(values[2]),
        green: toChannel(values[1]),
        kind: 'rgb',
        red: toChannel(values[0]),
      }
    default:
      return undefined
  }
}

// A palette entry, or nothing for an index outside the palette, which leaves the color as it was.
function paletteColor(field: string | undefined): LogColor | undefined {
  const index = toNumber(field ?? '')
  return inRange(index, 0, 255)
    ? { index, kind: 'palette' }
    : undefined
}

// A truecolor channel, an integer held to 0-255, so no other value can reach a style.
function toChannel(field: string | undefined): number {
  const value = toNumber(field ?? '')
  return Number.isNaN(value)
    ? 0
    : Math.min(255, Math.max(0, value))
}

/*
 * Splits a row's runs at each web address in its text, and gives every run of one address the same link. Addresses
 * are found in the text the row shows, so an address that runs across a change of color is still one link.
 */
function linkify(runs: readonly StyledRun[]): readonly LogSegment[] {
  const text = runs.map(run => run.text).join('')
  const addresses = text.includes('://')
    ? Array.from(text.matchAll(RE_WEB_LINK), match => ({
        end: match.index + match[0].length,
        link: { href: match[0] },
        start: match.index,
      }))
    : []
  if (addresses.length === 0) {
    return runs.map(run => ({ link: null, style: run.style, text: run.text }))
  }

  const segments: LogSegment[] = []
  let address = 0
  let runStart = 0
  for (const run of runs) {
    const runEnd = runStart + run.text.length
    let position = runStart
    while (position < runEnd) {
      while (address < addresses.length && addresses[address].end <= position) {
        address += 1
      }
      // The run's text up to the end of the address it is inside, or else up to the next address.
      const next = addresses.at(address)
      const inside = next !== undefined && next.start <= position
      const boundary = inside
        ? next.end
        : (next?.start ?? runEnd)
      const end = Math.min(runEnd, boundary)
      segments.push({
        link: inside ? next.link : null,
        style: run.style,
        text: run.text.slice(position - runStart, end - runStart),
      })
      position = end
    }
    runStart = runEnd
  }
  return segments
}
