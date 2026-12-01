import { RE_ANSI_FULL } from '@/app/core/regex.constants'

/**
 * Reads the Homebridge log into whole lines and names the source of each one: the plugin, accessory or part of
 * Homebridge that wrote it. The log view, the plugin log window and the download all read the log through this one
 * module, so a line belongs to the same source wherever it is shown or saved.
 *
 * The server sends the tail of the log file and then each new line. Its own banner lines end `\r\n`, log lines end
 * `\n\r`, and the tail can start part-way through a line, so a line is read only once its ending has arrived.
 *
 * Homebridge writes a line as a white `[timestamp]`, unless timestamps are turned off, then the logger's name in cyan
 * brackets. Under hb-service every logger writes in color, so the color codes mark where the name starts and ends, and
 * a `]` inside a name survives. Text without color falls back to its brackets: a leading bracket holding a time of
 * day, in any locale's digits, is the timestamp, and the bracket after it is the name.
 */

/** The source of a line Homebridge writes with a timestamp and no name. */
export const HOMEBRIDGE_SOURCE = 'Homebridge'

/** The source of every line from Homebridge's Matter subsystems, which each log under their own `Matter/...` name. */
export const MATTER_SOURCE = 'Matter'

const MATTER_NAME_PREFIX = 'Matter/'

/*
 * A colored prefix: any color resets left over from the line before, then an optional white `[timestamp]` and an
 * optional cyan `[name]`, each closed by a color reset. The name is read up to the `]` right before its reset, so a
 * name such as `Lamp [Kitchen]` keeps its own brackets. Homebridge and the supervisor write the plain color codes, and
 * the UI's own logger writes them with a leading `0;`.
 */
// eslint-disable-next-line no-control-regex
const RE_COLORED_PREFIX = /^(?:\x1B\[(?:0|39)?m)*(\x1B\[(?:0;)?37m\[[^\x1B]*\]\s*\x1B\[(?:0|39)?m)?\s*(?:\x1B\[(?:0;)?36m\[([^\x1B]*)\]\x1B\[(?:0|39)?m)?/

/*
 * A prefix without color: a leading bracket holding a time of day and followed by a space, as Homebridge writes its
 * timestamp, and then an optional `[name]`, read up to the `]` that a space or the end of the line follows. The time is
 * one or two digits and then two pairs, each after one separator, which every locale's own format writes and which
 * text a plugin or its child process prints straight to the console, such as `[h264 @ 0x7f8b...]`, `[1/3]` or an
 * address like `[192.168.10.20]`, does not. Such a line carries on the source before it.
 */
const RE_PLAIN_PREFIX = /^\[(?=[^\]]*(?<!\p{Nd})\p{Nd}{1,2}[^\p{Nd}\]]\p{Nd}{2}[^\p{Nd}\]]\p{Nd}{2}(?!\p{Nd}))[^\]]+\] (?:\[(.+?)\](?= |$))?/u

/**
 * One whole line of the log as it was written, color codes included and its line ending left off.
 *
 * `source` is null for a line before the first one that names a source, such as the server's banner and the partial
 * line the tail of the file starts with. Such a line shows only while no source is selected.
 *
 * `after` is the source that a run of lines Homebridge writes itself comes straight after, on each line of the run and
 * its continuations, and null on every other line. Homebridge reports a child bridge that cannot load its plugin in a
 * line that names no plugin, and this ties that line to the plugin whose lines it follows.
 */
export interface LogLine {
  readonly after: string | null
  readonly source: string | null
  readonly text: string
}

/**
 * What the log is narrowed to: the selected sources, where none selected means every line, and a lowercase search.
 * `withHomebridgeAfter` also passes the lines Homebridge writes itself straight after a selected source, as the plugin
 * log window shows them, where the picker on the logs page passes only the selected sources' own lines.
 */
export interface LogFilter {
  readonly search: string | null
  readonly sources: ReadonlySet<string>
  readonly withHomebridgeAfter: boolean
}

/** The filter that passes every line. */
export const NO_LOG_FILTER: LogFilter = {
  search: null,
  sources: new Set(),
  withHomebridgeAfter: false,
}

/**
 * Follows the log stream a chunk at a time. It holds back the text after the last line ending until the rest of that
 * line arrives, and carries the last source named onto the lines that name none, such as the rest of a stack trace or
 * of a message that spans several lines. A run of lines Homebridge writes itself also carries the source it came
 * after, until a line names another source.
 */
export class LogLineReader {
  private open = ''
  private source: string | null = null
  private after: string | null = null

  /** The text after the last line ending, still waiting for the rest of its line. */
  public get tail(): string {
    return this.open
  }

  /**
   * Read the next chunk of the stream.
   * @param chunk - the text as the server sent it
   * @returns the lines this chunk completes, in order
   */
  public read(chunk: string): LogLine[] {
    const pieces = (this.open + chunk).split('\n')
    // A `\r` right after the last `\n` is the rest of a `\n\r` ending, not the start of the next line.
    this.open = trimLeadingReturn(pieces.pop()!)
    const lines: LogLine[] = []
    for (const piece of pieces) {
      lines.push(this.toLine(trimLineEnding(piece)))
    }
    return lines
  }

  /**
   * End the stream, as at the end of a downloaded file, where the text after the last line ending is a whole line.
   * @returns that last line, or nothing when the stream ended on a line ending
   */
  public end(): LogLine[] {
    const text = trimLineEnding(this.open)
    this.open = ''
    if (!text) {
      return []
    }
    const line = this.toLine(text)
    return [line]
  }

  /** Start over, as for a new stream: nothing held back, and no source yet. */
  public reset(): void {
    this.open = ''
    this.source = null
    this.after = null
  }

  private toLine(text: string): LogLine {
    const source = readSource(text)
    if (source === HOMEBRIDGE_SOURCE) {
      // The first Homebridge line of a run takes the source before it, and the rest of the run keeps that one.
      if (this.source !== HOMEBRIDGE_SOURCE) {
        this.after = this.source
      }
    } else if (source !== undefined) {
      this.after = null
    }
    this.source = source ?? this.source
    return { after: this.after, source: this.source, text }
  }
}

/**
 * Whether a line passes a filter: it belongs to one of the selected sources, or the filter passes Homebridge's lines
 * after them and it is one, or none are selected, and it contains the search, ignoring case and color.
 * @param line - the line to test
 * @param filter - the filter to test it against
 */
export function matchesLogFilter(line: LogLine, filter: LogFilter): boolean {
  if (filter.sources.size > 0 && !isSelected(line, filter)) {
    return false
  }
  return filter.search === null || plainLogText(line.text).toLowerCase().includes(filter.search)
}

/**
 * Whether a filter narrows the log at all.
 * @param filter - the filter to check
 */
export function isLogFiltered(filter: LogFilter): boolean {
  return filter.sources.size > 0 || filter.search !== null
}

/**
 * A line's text without its color and other terminal codes, as it reads on screen.
 * @param text - the line as it was written
 */
export function plainLogText(text: string): string {
  return text.replace(RE_ANSI_FULL, '')
}

// Whether a line is one of the selected sources' own, or a Homebridge line after one of them where the filter passes those.
function isSelected(line: LogLine, filter: LogFilter): boolean {
  if (line.source !== null && filter.sources.has(line.source)) {
    return true
  }
  return filter.withHomebridgeAfter && line.after !== null && filter.sources.has(line.after)
}

// The source a line names, or undefined when it names none and so continues the source of the line before it.
function readSource(text: string): string | undefined {
  const [, timestamp, name] = RE_COLORED_PREFIX.exec(text) ?? []
  if (name !== undefined) {
    return sourceNamed(name)
  }
  if (timestamp !== undefined) {
    return HOMEBRIDGE_SOURCE
  }
  const plain = RE_PLAIN_PREFIX.exec(text)
  if (!plain) {
    return undefined
  }
  return plain[1] === undefined
    ? HOMEBRIDGE_SOURCE
    : sourceNamed(plain[1])
}

function sourceNamed(name: string): string {
  return name.startsWith(MATTER_NAME_PREFIX)
    ? MATTER_SOURCE
    : name
}

/*
 * Splitting on `\n` can leave the `\r` of a `\r\n` ending on the end of a line, or the `\r` of a `\n\r` ending at the
 * start of the next one. A line written with its own `\r\n` reaches the client as `\r\n\r`, which leaves a `\r` on
 * each side.
 */
function trimLineEnding(piece: string): string {
  const text = trimLeadingReturn(piece)
  if (text.endsWith('\r')) {
    return text.slice(0, -1)
  }
  return text
}

function trimLeadingReturn(text: string): string {
  if (text.startsWith('\r')) {
    return text.slice(1)
  }
  return text
}
