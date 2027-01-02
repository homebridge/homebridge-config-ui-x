import type { Rgb } from '@/app/core/utilities/terminal-contrast'

import { describe, expect, it } from 'vitest'

import { contrastRatio, DARK_TEXT_CONTRAST, lightenedOnDark, rgbFromHex } from '@/app/core/utilities/terminal-contrast'

/**
 * The shade that colored text gets on the dark background of a log. A dark terminal lightens its own text (xterm's
 * `minimumContrastRatio`), and the log view has to draw the same shade, so the numbers here are the ones Chrome showed
 * for a terminal: on its black page, and in a widget on the status page.
 */
describe('the contrast of colored text on a dark background', () => {
  const BLACK: Rgb = [0, 0, 0]
  const WIDGET: Rgb = [0x2B, 0x2B, 0x2B]

  // xterm's standard colors that are too dark to read on a dark background
  const RED: Rgb = [0xCC, 0x00, 0x00]
  const BLUE: Rgb = [0x34, 0x65, 0xA4]
  const MAGENTA: Rgb = [0x75, 0x50, 0x7B]
  const GRAY: Rgb = [0x55, 0x57, 0x53]

  it('asks for the contrast that normal text needs', () => {
    expect(DARK_TEXT_CONTRAST).toBe(4.5)
  })

  it('measures contrast from 1 to 21, whichever color comes first', () => {
    expect(contrastRatio([255, 255, 255], BLACK)).toBeCloseTo(21)
    expect(contrastRatio(BLACK, [255, 255, 255])).toBeCloseTo(21)
    expect(contrastRatio(WIDGET, WIDGET)).toBe(1)
    // The numbers of the problem: red on the black log page, and on the dark box of the log widget
    expect(contrastRatio(RED, BLACK)).toBeCloseTo(3.57, 2)
    expect(contrastRatio(RED, WIDGET)).toBeCloseTo(2.41, 2)
  })

  it.each([
    [
      'red',
      RED,
      [219, 70, 70],
      [230, 121, 121],
    ],
    [
      'blue',
      BLUE,
      [92, 131, 183],
      [124, 156, 198],
    ],
    [
      'magenta',
      MAGENTA,
      [144, 114, 149],
      [166, 142, 170],
    ],
    [
      'the gray of a debug line',
      GRAY,
      [118, 120, 117],
      [145, 147, 144],
    ],
  ] as const)('draws %s in the shade a dark terminal draws it in', (_name, color, onBlack, inWidget) => {
    expect(lightenedOnDark(color, BLACK)).toEqual(onBlack)
    expect(lightenedOnDark(color, WIDGET)).toEqual(inWidget)
    expect(contrastRatio(onBlack, BLACK)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(inWidget, WIDGET)).toBeGreaterThanOrEqual(4.5)
  })

  it('leaves a color that can be read as it is', () => {
    const yellow: Rgb = [0xC4, 0xA0, 0x00]
    const cyan: Rgb = [0x06, 0x98, 0x9A]

    expect(lightenedOnDark(yellow, BLACK)).toEqual(yellow)
    expect(lightenedOnDark(yellow, WIDGET)).toEqual(yellow)
    // Cyan can be read on black (6:1), and not quite on the lighter box of a widget (4:1)
    expect(lightenedOnDark(cyan, BLACK)).toEqual(cyan)
    expect(lightenedOnDark(cyan, WIDGET)).toEqual([31, 163, 165])
  })

  it('makes black text readable too', () => {
    expect(contrastRatio(lightenedOnDark(BLACK, BLACK), BLACK)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(lightenedOnDark(BLACK, WIDGET), WIDGET)).toBeGreaterThanOrEqual(4.5)
  })

  it('goes only as far as the contrast it is asked for', () => {
    // Dim text needs half the contrast: one step is enough for the gray, and red needs none
    expect(lightenedOnDark(GRAY, WIDGET, 2.25)).toEqual([102, 104, 101])
    expect(lightenedOnDark(RED, WIDGET, 2.25)).toEqual(RED)
  })

  it('stops at white', () => {
    expect(lightenedOnDark([250, 250, 250], [240, 240, 240])).toEqual([255, 255, 255])
  })

  it.each([
    [
      '#000000',
      [0, 0, 0],
    ],
    [
      '#2b2b2b',
      [43, 43, 43],
    ],
    [
      '#2B2B2B',
      [43, 43, 43],
    ],
    [
      '#ffffff',
      [255, 255, 255],
    ],
  ] as const)('reads %s as a color', (hex, channels) => {
    expect(rgbFromHex(hex)).toEqual(channels)
  })

  it.each([
    '#fff',
    '#00000000',
    'var(--log-view-background)',
    'rgb(0, 0, 0)',
    '',
  ])('reads %j as no color', (text) => {
    expect(rgbFromHex(text)).toBeNull()
  })
})
