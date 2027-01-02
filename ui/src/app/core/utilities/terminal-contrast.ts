/**
 * How far colored text has to stand out from the dark background of a terminal or of a log, and the shade a color is
 * drawn in when it does not. The 16 standard colors of a terminal are xterm's own, and on a dark background some of
 * them are hard to read: red has 3.6:1 on black and 2.4:1 on the dark box of a widget, where normal text needs 4.5:1.
 *
 * A dark terminal gets the ratio as xterm's `minimumContrastRatio`, and xterm then lightens its text by itself. The log
 * view draws its own text, so `lightenedOnDark` takes the very steps xterm takes (`increaseLuminance` in xterm's
 * `common/Color.ts`). That way a red line has the same red on the log page, in the log widget and in a terminal.
 */

/** A color as its red, green and blue channels, each from 0 to 255. */
export type Rgb = readonly [number, number, number]

/** The contrast that text needs against a dark background: the rule for normal text (WCAG AA). */
export const DARK_TEXT_CONTRAST = 4.5

/**
 * The contrast of two colors, from 1 (the same) to 21 (black on white), worked out as xterm works it out.
 * @param one - a color
 * @param other - the color it is seen against
 */
export function contrastRatio(one: Rgb, other: Rgb): number {
  const first = relativeLuminance(one)
  const second = relativeLuminance(other)
  return first < second
    ? (second + 0.05) / (first + 0.05)
    : (first + 0.05) / (second + 0.05)
}

/**
 * A color as it is, if it meets the ratio against the dark background behind it, and if not, the nearest lighter shade
 * that does: each channel goes a tenth of its way to full, again and again, until the ratio is met.
 * @param color - the color of the text
 * @param background - the dark color behind the text
 * @param ratio - the contrast to reach
 */
export function lightenedOnDark(color: Rgb, background: Rgb, ratio = DARK_TEXT_CONTRAST): Rgb {
  let [red, green, blue] = color
  while (contrastRatio([red, green, blue], background) < ratio && (red < 255 || green < 255 || blue < 255)) {
    red = Math.min(255, red + Math.ceil((255 - red) * 0.1))
    green = Math.min(255, green + Math.ceil((255 - green) * 0.1))
    blue = Math.min(255, blue + Math.ceil((255 - blue) * 0.1))
  }
  return [red, green, blue]
}

/**
 * A `#rrggbb` color as its channels, or null for any other text.
 * @param hex - the color as CSS
 */
export function rgbFromHex(hex: string): Rgb | null {
  const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex)
  return match === null
    ? null
    : [
        Number.parseInt(match[1], 16),
        Number.parseInt(match[2], 16),
        Number.parseInt(match[3], 16),
      ]
}

// How bright a color is, from 0 (black) to 1 (white)
function relativeLuminance([red, green, blue]: Rgb): number {
  return linear(red) * 0.2126 + linear(green) * 0.7152 + linear(blue) * 0.0722
}

function linear(channel: number): number {
  const value = channel / 255
  return value <= 0.03928
    ? value / 12.92
    : ((value + 0.055) / 1.055) ** 2.4
}
