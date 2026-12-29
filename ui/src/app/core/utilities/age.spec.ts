import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { describeAge } from '@/app/core/utilities/age'

describe('describeAge', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-28T12:00:00.000Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([
    ['2026-12-28T12:05:00.000Z', '1 minute ago'],
    ['2026-12-28T11:20:00.000Z', '40 minutes ago'],
    ['2026-12-28T10:59:00.000Z', '1 hour ago'],
    ['2026-12-27T12:01:00.000Z', '23 hours ago'],
    ['2026-12-23T12:00:00.000Z', '5 days ago'],
    ['2026-11-29T12:00:00.000Z', '29 days ago'],
    ['2026-09-27T12:00:00.000Z', '3 months ago'],
    ['2025-12-29T12:00:00.000Z', '11 months ago'],
    ['2025-07-27T12:00:00.000Z', '17 months ago'],
    ['2024-12-29T12:00:00.000Z', '23 months ago'],
    ['2024-12-28T12:00:00.000Z', '2 years ago'],
    ['2024-01-01T12:00:00.000Z', '2 years ago'],
  ])('describes %s as %s', (date, age) => {
    expect(describeAge(date, 'en')).toBe(age)
  })

  it.each([
    ['de', 'vor 5 Tagen'],
    ['fr', 'il y a 5 jours'],
    ['pl', '5 dni temu'],
    ['pt-BR', 'há 5 dias'],
    ['ja', '5 日前'],
  ])('uses the words and the grammar of the language: %s', (language, age) => {
    expect(describeAge('2026-12-23T12:00:00.000Z', language)).toBe(age)
  })
})
