import type { LogSegment } from '@/app/core/utilities/log-render'

import { describe, expect, it } from 'vitest'

import { PLAIN_LOG_STYLE, renderLogLine, toPlainLogText } from '@/app/core/utilities/log-render'

/**
 * Every code here is written with real ESC bytes, as \u001B: a bare `[31m` is ordinary text, and a test built on it
 * passes whether or not anything was read.
 */
const ESC = '\u001B'

/** The text a row shows, joined from its segments. */
function shown(segments: readonly LogSegment[]): string {
  return segments.map(segment => segment.text).join('')
}

/** Each segment as its text and the style fields that differ from plain text. */
function styled(segments: readonly LogSegment[]): Array<[string, Record<string, unknown>]> {
  return segments.map(segment => [
    segment.text,
    Object.fromEntries(Object.entries(segment.style).filter(([key, value]) => PLAIN_LOG_STYLE[key as keyof typeof PLAIN_LOG_STYLE] !== value)),
  ])
}

/** One code of each ECMA-48 class a line can carry, set between `before` and `after`, none of which may reach a row as text. */
const EVERY_CLASS: Array<[string, string]> = [
  ['an SGR code', `${ESC}[31m`],
  ['a cursor move', `${ESC}[3A`],
  ['an erase', `${ESC}[2K`],
  ['a private CSI', `${ESC}[?25l`],
  ['a CSI with an intermediate byte', `${ESC}[1 q`],
  ['an OSC ended by BEL', `${ESC}]0;window title\u0007`],
  ['an OSC ended by ST', `${ESC}]8;;https://example.com${ESC}\\`],
  ['a DCS', `${ESC}P1$r0m${ESC}\\`],
  ['an SOS', `${ESC}Xanything${ESC}\\`],
  ['a PM', `${ESC}^anything${ESC}\\`],
  ['an APC', `${ESC}_anything${ESC}\\`],
  ['an nF escape', `${ESC}(B`],
  ['an nF escape with two intermediate bytes', `${ESC}$(C`],
  ['an Fp escape', `${ESC}7`],
  ['an Fe escape', `${ESC}D`],
  ['an Fs escape', `${ESC}c`],
  ['a C0 control', '\u0007\u0008\u0000'],
  ['DEL', '\u007F'],
  ['a C1 control', '\u0085'],
  ['a C1 CSI', '\u009B31m'],
  ['a C1 OSC ended by a C1 ST', '\u009D0;window title\u009C'],
]

describe('rendering a log line', () => {
  it('shows text without codes as it was written, in one plain segment', () => {
    expect(renderLogLine('Homebridge is running on port 51826.')).toEqual([
      { link: null, style: PLAIN_LOG_STYLE, text: 'Homebridge is running on port 51826.' },
    ])
  })

  it('has no segments for an empty line', () => {
    expect(renderLogLine('')).toEqual([])
  })

  it('colors a line as Homebridge writes it', () => {
    const line = `${ESC}[37m[12/1/2026, 10:05:09 PM] ${ESC}[39m${ESC}[36m[Kitchen]${ESC}[39m Turned on.`

    expect(styled(renderLogLine(line))).toEqual([
      [
        '[12/1/2026, 10:05:09 PM] ',
        {
          foreground: { index: 7, kind: 'palette' },
        },
      ],
      [
        '[Kitchen]',
        {
          foreground: { index: 6, kind: 'palette' },
        },
      ],
      [' Turned on.', {}],
    ])
  })

  it('colors a line as the UI\'s own logger writes it', () => {
    const line = `${ESC}[0;37m[12/1/2026, 10:05:09 PM] ${ESC}[0m${ESC}[0;36m[Homebridge UI]${ESC}[0m Ready.`

    expect(styled(renderLogLine(line))).toEqual([
      [
        '[12/1/2026, 10:05:09 PM] ',
        {
          foreground: { index: 7, kind: 'palette' },
        },
      ],
      [
        '[Homebridge UI]',
        {
          foreground: { index: 6, kind: 'palette' },
        },
      ],
      [' Ready.', {}],
    ])
  })

  it.each([
    ['bold', '1', 'bold'],
    ['dim', '2', 'dim'],
    ['italic', '3', 'italic'],
    ['underline', '4', 'underline'],
    ['a double underline, as an underline', '21', 'underline'],
    ['inverse', '7', 'inverse'],
    ['hidden', '8', 'hidden'],
    ['strike', '9', 'strike'],
    ['overline', '53', 'overline'],
  ])('draws %s', (_name, code, attribute) => {
    expect(styled(renderLogLine(`${ESC}[${code}mtext`))).toEqual([
      [
        'text',
        { [attribute]: true },
      ],
    ])
  })

  it.each([
    ['bold and dim', '1;2', '22'],
    ['italic', '3', '23'],
    ['underline', '4', '24'],
    ['inverse', '7', '27'],
    ['hidden', '8', '28'],
    ['strike', '9', '29'],
    ['overline', '53', '55'],
    ['the foreground', '31', '39'],
    ['the background', '41', '49'],
    ['everything', '1;3;4;31;42', '0'],
    ['everything, from an empty code', '1;3;4;31;42', ''],
  ])('turns %s off again', (_name, on, off) => {
    expect(styled(renderLogLine(`${ESC}[${on}mone${ESC}[${off}mtwo`)).at(-1)).toEqual(['two', {}])
  })

  it('reads the bright colors', () => {
    expect(styled(renderLogLine(`${ESC}[91;104mtext`))).toEqual([
      [
        'text',
        {
          background: { index: 12, kind: 'palette' },
          foreground: { index: 9, kind: 'palette' },
        },
      ],
    ])
  })

  it('reads a 256-color code', () => {
    expect(styled(renderLogLine(`${ESC}[38;5;208;48;5;17mtext`))).toEqual([
      [
        'text',
        {
          background: { index: 17, kind: 'palette' },
          foreground: { index: 208, kind: 'palette' },
        },
      ],
    ])
  })

  it('reads a truecolor code', () => {
    expect(styled(renderLogLine(`${ESC}[38;2;255;128;0mtext`))).toEqual([
      [
        'text',
        {
          foreground: {
            blue: 0,
            green: 128,
            kind: 'rgb',
            red: 255,
          },
        },
      ],
    ])
  })

  it('holds each truecolor channel to 0-255', () => {
    expect(styled(renderLogLine(`${ESC}[48;2;300;128;999mtext`))).toEqual([
      [
        'text',
        {
          background: {
            blue: 255,
            green: 128,
            kind: 'rgb',
            red: 255,
          },
        },
      ],
    ])
  })

  it.each([
    ['with the colorspace slot', `${ESC}[38:2::255:128:0mtext`],
    ['with a colorspace named', `${ESC}[38:2:0:255:128:0mtext`],
    ['without the colorspace slot', `${ESC}[38:2:255:128:0mtext`],
  ])('reads a truecolor code written with colons, %s', (_name, line) => {
    expect(styled(renderLogLine(line))).toEqual([
      [
        'text',
        {
          foreground: {
            blue: 0,
            green: 128,
            kind: 'rgb',
            red: 255,
          },
        },
      ],
    ])
  })

  it('reads a 256-color code written with colons', () => {
    expect(styled(renderLogLine(`${ESC}[48:5:208mtext`))).toEqual([
      [
        'text',
        {
          background: { index: 208, kind: 'palette' },
        },
      ],
    ])
  })

  it('leaves the color as it was for an index outside the palette', () => {
    expect(styled(renderLogLine(`${ESC}[31m${ESC}[38;5;300mtext`))).toEqual([
      [
        'text',
        {
          foreground: { index: 1, kind: 'palette' },
        },
      ],
    ])
  })

  it('steps past a color kind it does not know, and reads the code after it', () => {
    // Read as a code of its own, the unknown kind 9 would set strike.
    expect(styled(renderLogLine(`${ESC}[38;9;31mtext`))).toEqual([
      [
        'text',
        {
          foreground: { index: 1, kind: 'palette' },
        },
      ],
    ])
  })

  it.each([
    ['as truecolor', '58;2;0;1;2'],
    ['from the palette', '58;5;0'],
    ['written with colons', '58:2::0:1:2'],
  ])('reads an underline color %s without drawing it or taking its fields for codes', (_name, code) => {
    // Read as codes of their own, 0 would reset the style, 1 set bold and 2 set dim.
    expect(styled(renderLogLine(`${ESC}[3;${code};9mtext`))).toEqual([
      [
        'text',
        { italic: true, strike: true },
      ],
    ])
  })

  it('reads an underline style written with colons, where style 0 is none', () => {
    expect(styled(renderLogLine(`${ESC}[4:3mone${ESC}[4:0mtwo`))).toEqual([
      [
        'one',
        { underline: true },
      ],
      ['two', {}],
    ])
  })

  it('sets no style from a CSI with a private marker, though it ends in m', () => {
    expect(styled(renderLogLine(`${ESC}[>4;2mtext`))).toEqual([
      ['text', {}],
    ])
  })

  it('carries the style across a carriage return', () => {
    expect(styled(renderLogLine(`${ESC}[31mone\rtwo`))).toEqual([
      [
        'two',
        {
          foreground: { index: 1, kind: 'palette' },
        },
      ],
    ])
  })

  it('keeps one run where the codes between its words change nothing', () => {
    expect(styled(renderLogLine(`${ESC}[31mone ${ESC}[31m${ESC}[39m${ESC}[31mtwo`))).toEqual([
      [
        'one two',
        {
          foreground: { index: 1, kind: 'palette' },
        },
      ],
    ])
  })

  describe('the codes a line carries', () => {
    it.each(EVERY_CLASS)('drops %s', (_name, code) => {
      expect(shown(renderLogLine(`before${code}after`))).toBe('beforeafter')
    })

    it('drops an OSC that the line ends before it is finished', () => {
      expect(shown(renderLogLine(`before${ESC}]8;;https://example.com`))).toBe('before')
    })

    it('drops a CSI that the line ends before its final byte', () => {
      expect(shown(renderLogLine(`before${ESC}[38;5`))).toBe('before')
    })

    it('drops a lone ESC at the end of a line', () => {
      expect(shown(renderLogLine(`before${ESC}`))).toBe('before')
    })

    it('ends a control string at an ESC that opens another sequence', () => {
      expect(shown(renderLogLine(`before${ESC}]0;title${ESC}[31mafter`))).toBe('beforeafter')
    })

    it('keeps a tab', () => {
      expect(shown(renderLogLine('one\ttwo'))).toBe('one\ttwo')
    })

    it('keeps a tab in a line that carries a code', () => {
      // A line whose only control characters are tabs skips the scanner, so the scanner meets a tab only beside a code.
      expect(shown(renderLogLine(`${ESC}[31mone\ttwo`))).toBe('one\ttwo')
    })
  })

  describe('a carriage return inside a line', () => {
    it('shows the last part, as a progress meter leaves it', () => {
      expect(shown(renderLogLine('frame=1\rframe=2\rframe=3'))).toBe('frame=3')
    })

    it('shows the last part that has text in it', () => {
      // The line can still end in a carriage return after its line ending is taken off.
      expect(shown(renderLogLine('frame=1\rframe=2\r\r'))).toBe('frame=2')
    })

    it('shows nothing for a line of carriage returns', () => {
      expect(renderLogLine('\r\r')).toEqual([])
    })

    it('counts only text as text, not the codes in a part', () => {
      expect(shown(renderLogLine(`done\r${ESC}[2K${ESC}[0m`))).toBe('done')
    })
  })

  describe('web addresses', () => {
    it('links an https address, leaving off the punctuation after it', () => {
      const segments = renderLogLine('See https://homebridge.io/w/Basic-Troubleshooting.')

      expect(segments.map(segment => [segment.text, segment.link?.href ?? null])).toEqual([
        ['See ', null],
        ['https://homebridge.io/w/Basic-Troubleshooting', 'https://homebridge.io/w/Basic-Troubleshooting'],
        ['.', null],
      ])
    })

    it('links an http address', () => {
      expect(renderLogLine('Open http://192.168.1.20:8581 to log in').map(segment => segment.link?.href ?? null)).toEqual([
        null,
        'http://192.168.1.20:8581',
        null,
      ])
    })

    it('links an address that runs across a change of color as one link', () => {
      const segments = renderLogLine(`${ESC}[36mhttps://example.com/${ESC}[33mpath${ESC}[39m done`)

      expect(segments.map(segment => segment.text)).toEqual(['https://example.com/', 'path', ' done'])
      expect(segments[0].link).not.toBeNull()
      expect(segments[1].link).toBe(segments[0].link)
      expect(segments[2].link).toBeNull()
    })

    it('gives each address its own link', () => {
      const segments = renderLogLine('https://example.com/a https://example.com/a')

      expect(segments[0].link).not.toBe(segments[2].link)
    })

    it.each([
      ['a script', 'javascript:alert(1)'],
      ['another scheme', 'ftp://example.com/file'],
      ['an address with no scheme', 'www.example.com'],
    ])('does not link %s', (_name, text) => {
      expect(renderLogLine(`Go to ${text} now`).every(segment => segment.link === null)).toBe(true)
    })

    it('reads markup as text', () => {
      expect(renderLogLine('<img src=x onerror=alert(1)>')).toEqual([
        { link: null, style: PLAIN_LOG_STYLE, text: '<img src=x onerror=alert(1)>' },
      ])
    })
  })
})

describe('the plain text of a line', () => {
  it('is the line itself when it has no codes', () => {
    const line = 'Homebridge is running.'

    expect(toPlainLogText(line)).toBe(line)
  })

  it('leaves out the color codes', () => {
    expect(toPlainLogText(`${ESC}[36m[Kitchen]${ESC}[39m Turned on.${ESC}[K`)).toBe('[Kitchen] Turned on.')
  })

  it.each(EVERY_CLASS)('leaves out %s', (_name, code) => {
    expect(toPlainLogText(`before${code}after`)).toBe('beforeafter')
  })

  it('is what the row shows after a carriage return', () => {
    // Search and the filtered download read the line this way, so neither finds text the row does not show.
    expect(toPlainLogText('frame=1\rframe=2\r')).toBe(renderLogLine('frame=1\rframe=2\r')[0].text)
  })

  it('reads each line of a run of lines on its own, and keeps them apart', () => {
    expect(toPlainLogText(`${ESC}[31mnpm ERR! code E404${ESC}[39m\r\nfetch 1/2\rfetch 2/2\r\n`)).toBe('npm ERR! code E404\nfetch 2/2\n')
  })
})
