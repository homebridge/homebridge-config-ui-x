import type { LogColor, LogStyle } from '@/app/core/utilities/log-render'
import type { Rgb } from '@/app/core/utilities/terminal-contrast'

import { logColorKey } from '@/app/core/utilities/log-render'
import { DARK_TEXT_CONTRAST, lightenedOnDark, rgbFromHex } from '@/app/core/utilities/terminal-contrast'

/**
 * The colors the log view draws a styled run in. Dark is the palette a terminal shows: xterm's default 16 colors, the
 * 6x6x6 color cube, the grays and truecolor as a line gives it. A color that is too dark to read on the dark background
 * behind the view (red, blue, the gray of a debug line) is drawn in a lighter shade of itself, the one a dark terminal
 * draws it in (`terminal-contrast.ts`). Light draws text on the page itself in the same palette held to a 4.5:1
 * contrast on white, so each color that would read too faintly on a white page is drawn as a darker shade of its own
 * hue, and the white Homebridge timestamps become a gray that reads. Text on a fill of its own is read against that
 * fill, so it keeps its color as given.
 */

/** The lighting the log view is drawn in, from the terminal setting. */
export type LogLighting = 'dark' | 'light'

/** The colors of a run as CSS values, where null is the view's own default. */
export interface LogRunColors {
  readonly background: string | null
  readonly color: string | null
}

// xterm's default 16 colors: black, red, green, yellow, blue, magenta, cyan and white, then the bright variant of each.
const BASE_COLORS: readonly Rgb[] = [
  [0x2E, 0x34, 0x36],
  [0xCC, 0x00, 0x00],
  [0x4E, 0x9A, 0x06],
  [0xC4, 0xA0, 0x00],
  [0x34, 0x65, 0xA4],
  [0x75, 0x50, 0x7B],
  [0x06, 0x98, 0x9A],
  [0xD3, 0xD7, 0xCF],
  [0x55, 0x57, 0x53],
  [0xEF, 0x29, 0x29],
  [0x8A, 0xE2, 0x34],
  [0xFC, 0xE9, 0x4F],
  [0x72, 0x9F, 0xCF],
  [0xAD, 0x7F, 0xA8],
  [0x34, 0xE2, 0xE2],
  [0xEE, 0xEE, 0xEC],
]

// The level each channel takes at each of the six steps of the color cube, palette entries 16 to 231.
const CUBE_LEVELS = [0x00, 0x5F, 0x87, 0xAF, 0xD7, 0xFF]

// The most relative luminance a color can have and still meet 4.5:1 against white, whose luminance is 1.
const MAX_LUMINANCE_ON_WHITE = 1.05 / 4.5 - 0.05

// The view's own default colors, which its element carries for its lighting. An inverse run with no colors of its own
// swaps them.
const DEFAULT_FOREGROUND = 'var(--log-view-foreground)'
const DEFAULT_BACKGROUND = 'var(--log-view-background)'

// The most colors each cache holds. The palette's 256 entries always fit, and a log that runs through more truecolor
// values than this, as gradients do, starts the cache over rather than growing it without end.
const MAX_CACHED_COLORS = 4096

// How text is held to a contrast: the name its colors are kept under, and the shade it gives a color.
interface Hold {
  readonly name: string
  readonly shade: (rgb: Rgb) => Rgb
}

// Text on the white page of a light view
const ON_WHITE: Hold = { name: 'white', shade: heldToContrast }

// Each resolved color as CSS, keyed by `logColorKey`: as given, for every fill and for text on a fill, and for each
// hold by its name, for text on the light page or on the dark background of the view.
const givenColors = new Map<number, string>()
const heldColors = new Map<string, Map<number, string>>()

/**
 * The colors to draw a run in. Inverse swaps the foreground and background, the view's defaults included, bold draws
 * a base color (0-7) in its bright variant, and dim draws the text at half its strength over whatever is behind it, as
 * a terminal does.
 * @param style - the run's style
 * @param lighting - the lighting the view is drawn in
 * @param behind - the color behind a dark view as `#rrggbb`: black on a page, lighter in a widget. Text is measured
 * against it, so text behind which the color is not known keeps the color it was given
 */
export function runColors(style: LogStyle, lighting: LogLighting, behind: string | null = null): LogRunColors {
  const foreground = style.inverse ? style.background : style.foreground
  const background = style.inverse ? style.foreground : style.background

  let fill: string | null = null
  if (background !== null) {
    fill = cssColor(background, null)
  } else if (style.inverse) {
    fill = DEFAULT_FOREGROUND
  }

  // Hidden text keeps its place and its fill, and shows nothing.
  if (style.hidden) {
    return { background: fill, color: 'transparent' }
  }

  // The hold is for text read on the white page or on the dark background of the view, so text on a fill of its own
  // keeps the color it was given.
  let color: string | null = null
  if (foreground !== null) {
    let hold: Hold | null = null
    if (fill === null) {
      hold = lighting === 'light'
        ? ON_WHITE
        : onDark(behind, style.dim)
    }
    color = cssColor(brightened(foreground, style.bold), hold)
  } else if (style.inverse) {
    color = DEFAULT_BACKGROUND
  }

  if (style.dim) {
    color = `color-mix(in srgb, ${color ?? DEFAULT_FOREGROUND} 50%, transparent)`
  }

  return { background: fill, color }
}

// Bold draws a base color in its bright variant.
function brightened(color: LogColor, bold: boolean): LogColor {
  return bold && color.kind === 'palette' && color.index < 8
    ? { index: color.index + 8, kind: 'palette' }
    : color
}

// The hold for text on the dark background of a view. Dim text needs half the contrast, as in a terminal, or it would
// look the same as text that is not dim.
function onDark(behind: string | null, dim: boolean): Hold | null {
  const background = behind === null
    ? null
    : rgbFromHex(behind)
  if (background === null) {
    return null
  }
  const ratio = dim
    ? DARK_TEXT_CONTRAST / 2
    : DARK_TEXT_CONTRAST
  return {
    name: `${background.join(',')} ${ratio}`,
    shade: rgb => lightenedOnDark(rgb, background, ratio),
  }
}

// A color as CSS, as given or held to a contrast, worked out once for each color.
function cssColor(color: LogColor, hold: Hold | null): string {
  let cache = givenColors
  if (hold !== null) {
    cache = heldColors.get(hold.name) ?? new Map()
    heldColors.set(hold.name, cache)
  }
  const key = logColorKey(color)
  let css = cache.get(key)
  if (css === undefined) {
    const rgb = toRgb(color)
    css = toCss(hold === null
      ? rgb
      : hold.shade(rgb))
    remember(cache, key, css)
  }
  return css
}

function remember(cache: Map<number, string>, key: number, css: string): void {
  if (cache.size >= MAX_CACHED_COLORS) {
    cache.clear()
  }
  cache.set(key, css)
}

function toRgb(color: LogColor): Rgb {
  if (color.kind === 'rgb') {
    return [color.red, color.green, color.blue]
  }
  const index = color.index
  if (index < 16) {
    return BASE_COLORS[index]
  }
  if (index < 232) {
    const cube = index - 16
    return [CUBE_LEVELS[Math.floor(cube / 36)], CUBE_LEVELS[Math.floor(cube / 6) % 6], CUBE_LEVELS[cube % 6]]
  }
  const gray = 8 + (index - 232) * 10
  return [gray, gray, gray]
}

function toCss([red, green, blue]: Rgb): string {
  return `rgb(${red}, ${green}, ${blue})`
}

/*
 * A color darkened, if it needs to be, to the most luminance that meets 4.5:1 against white. Each channel is scaled by
 * the same factor in linear light, which keeps the hue, and each is rounded down after, so the result never falls
 * short of the floor.
 */
function heldToContrast(rgb: Rgb): Rgb {
  const linear = rgb.map(toLinear)
  const luminance = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
  if (luminance <= MAX_LUMINANCE_ON_WHITE) {
    return rgb
  }
  const scale = MAX_LUMINANCE_ON_WHITE / luminance
  return [
    fromLinear(linear[0] * scale),
    fromLinear(linear[1] * scale),
    fromLinear(linear[2] * scale),
  ]
}

// The sRGB transfer function, from a 0-255 channel to linear light and back.
function toLinear(channel: number): number {
  const value = channel / 255
  return value <= 0.04045
    ? value / 12.92
    : ((value + 0.055) / 1.055) ** 2.4
}

function fromLinear(light: number): number {
  const value = light <= 0.0031308
    ? light * 12.92
    : 1.055 * light ** (1 / 2.4) - 0.055
  return Math.floor(value * 255)
}
