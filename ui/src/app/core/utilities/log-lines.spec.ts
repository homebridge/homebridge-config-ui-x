import type { LogFilter, LogLine } from '@/app/core/utilities/log-lines'

import { describe, expect, it } from 'vitest'

import {
  HOMEBRIDGE_SOURCE,
  isLogFiltered,
  LogLineReader,
  matchesLogFilter,
  MATTER_SOURCE,
  NO_LOG_FILTER,
} from '@/app/core/utilities/log-lines'

/**
 * Every fixture here is a line in the shape a real logger writes it, rebuilt
 * from that logger's own code: Homebridge's logger colors through chalk (`37m`
 * white, `36m` cyan, `39m` to reset), the UI's logger through bash-color (`0;37m`,
 * `0;36m`, `0m`), and the hb-service supervisor writes its codes by hand. ⚠️ Real
 * ESC bytes, written as \u001B: a bare `36m[` is ordinary text, which no logger
 * writes.
 */
const STAMP = '12/1/2026, 10:05:09 PM'

/** A line as Homebridge's logger writes it: the white timestamp keeps its trailing space inside the color. */
function homebridgeLine(name: string | null, message: string, timestamp: string | null = STAMP): string {
  const stamp = timestamp === null
    ? ''
    : `\u001B[37m[${timestamp}] \u001B[39m`
  const prefix = name === null
    ? ''
    : `\u001B[36m[${name}]\u001B[39m `
  return `${stamp}${prefix}${message}`
}

/** A line as the UI's own logger writes it, through bash-color. */
function uiLine(message: string): string {
  return `\u001B[0;37m[${STAMP}] \u001B[0m\u001B[0;36m[Homebridge UI]\u001B[0m ${message}`
}

/** A line as the hb-service supervisor writes it, with the space after the timestamp outside its color. */
function supervisorLine(message: string): string {
  return `\u001B[37m[${STAMP}]\u001B[0m \u001B[36m[HB Supervisor]\u001B[0m [INFO] ${message}`
}

/** Read one stream from the start, the way the log view receives it. */
function read(...chunks: string[]): LogLine[] {
  const reader = new LogLineReader()
  return chunks.flatMap(chunk => reader.read(chunk))
}

/** Read whole lines, each ended the way the log ends its lines. */
function linesOf(...lines: string[]): LogLine[] {
  return read(lines.map(line => `${line}\n\r`).join(''))
}

function sourcesOf(...lines: string[]): Array<string | null> {
  return linesOf(...lines).map(line => line.source)
}

function aftersOf(...lines: string[]): Array<string | null> {
  return linesOf(...lines).map(line => line.after)
}

function filterOf(sources: string[], search: string | null = null, withHomebridgeAfter = false): LogFilter {
  return {
    search,
    sources: new Set(sources),
    withHomebridgeAfter,
  }
}

describe('reading the log into lines', () => {
  describe('line endings', () => {
    it('splits on both orders of line ending', () => {
      // The server's banner ends its lines `\r\n` and the log itself `\n\r`
      expect(read('Loading logs using native method...\r\nline one\n\rline two\n\r').map(line => line.text))
        .toEqual(['Loading logs using native method...', 'line one', 'line two'])
    })

    it('keeps a line that carried its own carriage return clean', () => {
      // `\r\n` written by a plugin reaches the client as `\r\n\r`
      expect(read('progress\r\n\rnext\n\r').map(line => line.text)).toEqual(['progress', 'next'])
    })

    it('keeps blank lines', () => {
      expect(read('one\n\r\n\rtwo\n\r').map(line => line.text)).toEqual(['one', '', 'two'])
    })

    it('holds a partial line back until the rest of it arrives', () => {
      const reader = new LogLineReader()

      expect(reader.read('\u001B[36m[Kitc')).toEqual([])
      expect(reader.tail).toBe('\u001B[36m[Kitc')

      expect(reader.read('hen]\u001B[39m Turned on.\n\r')).toEqual([
        { after: null, source: 'Kitchen', text: '\u001B[36m[Kitchen]\u001B[39m Turned on.' },
      ])
      expect(reader.tail).toBe('')
    })

    it('reads a line once when its ending is split across two chunks', () => {
      expect(read('one\n', '\rtwo\n\r').map(line => line.text)).toEqual(['one', 'two'])
      expect(read('banner\r', '\nnext\n\r').map(line => line.text)).toEqual(['banner', 'next'])
    })

    it('takes the text after the last ending as a whole line at the end of the stream', () => {
      // A downloaded file can end without a line ending
      const reader = new LogLineReader()

      expect(reader.read('one\ntwo').map(line => line.text)).toEqual(['one'])
      expect(reader.end().map(line => line.text)).toEqual(['two'])
      expect(reader.end()).toEqual([])
    })

    it('ends with nothing more when the stream ended on a line ending', () => {
      const reader = new LogLineReader()
      reader.read('one\n')

      expect(reader.end()).toEqual([])
    })

    it('forgets the partial line and the source when reset', () => {
      const reader = new LogLineReader()
      reader.read(`${homebridgeLine('Kitchen', 'Turned on.')}\n\rpart of a`)

      reader.reset()

      expect(reader.tail).toBe('')
      expect(reader.read('continued\n\r')).toEqual([
        { after: null, source: null, text: 'continued' },
      ])
    })

    it('forgets the source a run of Homebridge lines came after when reset', () => {
      const reader = new LogLineReader()
      reader.read(`${homebridgeLine('Kitchen', 'Turned on.')}\n\r${homebridgeLine(null, 'Loaded 12 accessories.')}\n\r`)

      reader.reset()

      // A line naming no source would otherwise carry the run on into the new stream
      expect(reader.read('continued\n\r')).toEqual([
        { after: null, source: null, text: 'continued' },
      ])
    })
  })

  describe('the source of a line', () => {
    it('is the cyan name after the white timestamp', () => {
      expect(sourcesOf(homebridgeLine('Kitchen Lights', 'Turned on.'))).toEqual(['Kitchen Lights'])
    })

    it('is the cyan name when timestamps are turned off', () => {
      expect(sourcesOf(homebridgeLine('Kitchen Lights', 'Turned on.', null))).toEqual(['Kitchen Lights'])
    })

    it('is Homebridge for a timestamp with no name', () => {
      expect(sourcesOf(homebridgeLine(null, 'Loaded 12 accessories.'))).toEqual([HOMEBRIDGE_SOURCE])
    })

    it('reads the UI logger\'s codes', () => {
      expect(sourcesOf(uiLine('Homebridge UI is listening on port 8581.'))).toEqual(['Homebridge UI'])
    })

    it('reads the supervisor\'s codes', () => {
      expect(sourcesOf(supervisorLine('Starting Homebridge.'))).toEqual(['HB Supervisor'])
    })

    it('gathers every Matter subsystem under one source', () => {
      expect(sourcesOf(
        homebridgeLine('Matter/Server', 'Started.'),
        homebridgeLine('Matter/Behaviors', 'Registered.'),
      )).toEqual([MATTER_SOURCE, MATTER_SOURCE])
    })

    it('is the package name for a child bridge\'s own lines', () => {
      expect(sourcesOf(homebridgeLine('homebridge-example', 'Launched child bridge with PID 4242.'))).toEqual(['homebridge-example'])
    })

    it('keeps a bracket inside a name', () => {
      // The name runs to the color reset, not to the first `]`
      expect(sourcesOf(homebridgeLine('Lamp [Kitchen]', 'Turned on.'))).toEqual(['Lamp [Kitchen]'])
    })

    it('looks past a color reset left over from the line before', () => {
      // The server's banner ends its color after its last line ending, so the
      // reset lands at the start of the first log line
      expect(sourcesOf(`\u001B[0m${homebridgeLine('Kitchen', 'Turned on.')}`)).toEqual(['Kitchen'])
    })

    it('carries on from the line before when a line names none', () => {
      expect(sourcesOf(
        homebridgeLine('Kitchen', 'Error: offline'),
        '    at connect (index.js:1:1)',
        '',
        homebridgeLine('Hallway', 'Turned on.'),
      )).toEqual([
        'Kitchen',
        'Kitchen',
        'Kitchen',
        'Hallway',
      ])
    })

    it('carries on from the line before for a core line when timestamps are turned off', () => {
      // Without a timestamp, a line from Homebridge itself has no prefix at all,
      // so it cannot be told from the rest of a plugin's message
      expect(sourcesOf(
        homebridgeLine('Kitchen', 'Turned on.', null),
        '\u001B[31mHomebridge failed to start.\u001B[39m',
      )).toEqual(['Kitchen', 'Kitchen'])
    })

    it('has no source before the first line that names one', () => {
      // The banner, and the partial line the tail of the file starts with
      const lines = read(
        '\u001B[0;36mLoading logs using native method...\r\n\u001B[0m',
        '\u001B[0;36mFile: /var/lib/homebridge/homebridge.log\r\n\r\n\u001B[0m',
        'ccessories.\n\r',
        `${homebridgeLine('Kitchen', 'Turned on.')}\n\r`,
      )

      expect(lines.map(line => line.source)).toEqual([null, null, null, null, 'Kitchen'])
    })

    it('has no source for the server\'s own messages before any line', () => {
      expect(sourcesOf('\u001B[0;31mNo log file exists at path: /var/lib/homebridge/homebridge.log\u001B[0m')).toEqual([null])
    })

    describe('without color', () => {
      const date = new Date(Date.UTC(2026, 11, 1, 22, 5, 9))

      it.each([
        'en-US',
        'fi-FI',
        'da-DK',
        'de-DE',
        'ja-JP',
        'ar-EG',
        'fa-IR',
      ])('reads a %s timestamp as the timestamp, not the name', (locale) => {
        // Some locales use no colon, and some use digits other than 0-9
        const stamp = date.toLocaleString(locale, { timeZone: 'UTC' })

        expect(sourcesOf(`[${stamp}] [Kitchen] Turned on.`, `[${stamp}] Loaded 12 accessories.`)).toEqual(['Kitchen', HOMEBRIDGE_SOURCE])
      })

      it('keeps a bracket inside a name', () => {
        expect(sourcesOf(`[${STAMP}] [Lamp [Kitchen]] Turned on.`)).toEqual(['Lamp [Kitchen]'])
      })

      it('reads the source a Homebridge line comes after', () => {
        expect(aftersOf(`[${STAMP}] [Kitchen] Turned on.`, `[${STAMP}] Child bridge failed to load plugin:`)).toEqual([null, 'Kitchen'])
      })

      it.each([
        '[Error: offline]',
        '[object Object]',
        '[fe80::1]:51826 is not reachable.',
        '[Kitchen] Turned on.',
        '[h264 @ 0x7f8b2c0a1200] error while decoding MB 12 34',
        '[192.168.10.20] connected',
        '[1/3] Resolving packages...',
        '[ 1, 2, 3 ] done',
      ])('carries on from the line before for %s', (line) => {
        // Printed straight to the console by a plugin or its child process, so not a timestamp and a name
        expect(sourcesOf(homebridgeLine('Hallway', 'Turned on.'), line)).toEqual(['Hallway', 'Hallway'])
      })
    })
  })

  describe('the source a Homebridge line comes after', () => {
    it('is the source of the line straight before it', () => {
      // Homebridge reports a child bridge that cannot load its plugin without naming the plugin
      expect(aftersOf(
        homebridgeLine('homebridge-example', 'Launched child bridge with PID 4242.'),
        homebridgeLine(null, 'Child bridge failed to load plugin:'),
      )).toEqual([null, 'homebridge-example'])
    })

    it('carries on through a run of Homebridge lines and their continuations', () => {
      expect(aftersOf(
        homebridgeLine('Kitchen', 'Turned on.'),
        '    at continuation (index.js:1:1)',
        homebridgeLine(null, 'Child bridge failed to load plugin:'),
        '    at loadPlugin (index.js:1:1)',
        '',
        homebridgeLine(null, 'Child bridge process ended.'),
      )).toEqual([
        null,
        null,
        'Kitchen',
        'Kitchen',
        'Kitchen',
        'Kitchen',
      ])
    })

    it('ends at a line that names another source', () => {
      expect(aftersOf(
        homebridgeLine('Kitchen', 'Turned on.'),
        homebridgeLine(null, 'Loaded 12 accessories.'),
        homebridgeLine('Hallway', 'Turned on.'),
        '    at continuation (index.js:1:1)',
      )).toEqual([null, 'Kitchen', null, null])
    })

    it('is the latest source named, not the first', () => {
      expect(aftersOf(
        homebridgeLine('Kitchen', 'Turned on.'),
        homebridgeLine('Hallway', 'Turned on.'),
        homebridgeLine(null, 'Loaded 12 accessories.'),
      )).toEqual([null, null, 'Hallway'])
    })

    it('is null before any source', () => {
      expect(aftersOf(
        '\u001B[0;36mLoading logs using native method...\u001B[0m',
        homebridgeLine(null, 'Loaded 12 accessories.'),
      )).toEqual([null, null])
    })
  })
})

describe('filtering the log', () => {
  const kitchen: LogLine = { after: null, source: 'Kitchen', text: '\u001B[36m[Kitchen]\u001B[39m Turned \u001B[1mON\u001B[22m.' }
  const hallway: LogLine = { after: null, source: 'Hallway', text: '\u001B[36m[Hallway]\u001B[39m Turned off.' }
  const banner: LogLine = { after: null, source: null, text: 'Loading logs using native method...' }
  const failure: LogLine = { after: 'Kitchen', source: HOMEBRIDGE_SOURCE, text: 'Child bridge failed to load plugin:' }
  const running: LogLine = { after: 'Hallway', source: HOMEBRIDGE_SOURCE, text: 'Homebridge is running.' }

  it('passes everything when nothing is filtered', () => {
    expect([kitchen, hallway, banner].filter(line => matchesLogFilter(line, NO_LOG_FILTER))).toEqual([kitchen, hallway, banner])
    expect(isLogFiltered(NO_LOG_FILTER)).toBe(false)
  })

  it('passes only the selected sources, and no line without one', () => {
    const filter = filterOf(['Kitchen'])

    expect([kitchen, hallway, banner].filter(line => matchesLogFilter(line, filter))).toEqual([kitchen])
    expect(isLogFiltered(filter)).toBe(true)
  })

  it('searches the text as it reads on screen', () => {
    // The search is lowercased by the service; the colors and the case of the line do not matter
    expect(matchesLogFilter(kitchen, filterOf([], 'turned on.'))).toBe(true)
    expect(matchesLogFilter(hallway, filterOf([], 'turned on.'))).toBe(false)
    expect(matchesLogFilter(banner, filterOf([], 'loading'))).toBe(true)
    expect(isLogFiltered(filterOf([], 'turned'))).toBe(true)
  })

  it('needs both the source and the search to match', () => {
    const filter = filterOf(['Kitchen', 'Hallway'], 'off')

    expect([kitchen, hallway, banner].filter(line => matchesLogFilter(line, filter))).toEqual([hallway])
  })

  it('leaves out a Homebridge line after a selected source unless the filter passes those', () => {
    // The picker on the logs page passes only the selected sources' own lines
    expect(matchesLogFilter(failure, filterOf(['Kitchen']))).toBe(false)
  })

  it('passes a Homebridge line after a selected source where the filter passes those', () => {
    // As the plugin log window does
    const filter = filterOf(['Kitchen'], null, true)
    const lines = [
      kitchen,
      hallway,
      banner,
      failure,
      running,
    ]

    expect(lines.filter(line => matchesLogFilter(line, filter))).toEqual([kitchen, failure])
  })

  it('needs the search to match a Homebridge line after a selected source as well', () => {
    expect(matchesLogFilter(failure, filterOf(['Kitchen'], 'failed', true))).toBe(true)
    expect(matchesLogFilter(failure, filterOf(['Kitchen'], 'running', true))).toBe(false)
  })

  it('searches only the text a row shows after a carriage return', () => {
    // A progress meter rewrites its line in place, so the steps it wrote over are not on screen to be found.
    const progress: LogLine = { after: null, source: 'Camera', text: '\u001B[36m[Camera]\u001B[39m frame=1\rframe=2\r' }

    expect(matchesLogFilter(progress, filterOf([], 'frame=2'))).toBe(true)
    expect(matchesLogFilter(progress, filterOf([], 'frame=1'))).toBe(false)
  })

  it('searches past the codes the line carries, whatever their kind', () => {
    const linked: LogLine = { after: null, source: null, text: 'See \u001B]8;;https://example.com\u0007the guide\u001B]8;;\u0007 for help.' }

    expect(matchesLogFilter(linked, filterOf([], 'see the guide for help.'))).toBe(true)
  })
})
