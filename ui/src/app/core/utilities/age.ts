import dayjs from 'dayjs'

/**
 * How long ago a date was, in the words of the language: "40 minutes ago", "5 days ago", "17 months ago" or "2 years ago".
 * Always rounded down, so "3 months ago" is at least 3 months. In months up to 2 years, as "1 year ago" would hide a lot.
 */
export function describeAge(date: string, language?: string): string {
  const now = dayjs()
  const formatter = new Intl.RelativeTimeFormat(language || undefined, { numeric: 'always' })

  for (const [unit, least] of [
    ['year', 2],
    ['month', 1],
    ['day', 1],
    ['hour', 1],
  ] as const) {
    const count = now.diff(date, unit)
    if (count >= least) {
      return formatter.format(-count, unit)
    }
  }
  // At least 1, also when the clock of this device is a bit behind
  return formatter.format(-Math.max(1, now.diff(date, 'minute')), 'minute')
}
