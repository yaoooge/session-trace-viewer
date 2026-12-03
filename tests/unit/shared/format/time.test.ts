import { describe, expect, it } from 'vitest'
import { formatDateTime, formatTime } from '@/shared/format/time'

describe('step time formatting', () => {
  it('formats a step start with millisecond precision', () => {
    const timestamp = new Date(2026, 7, 12, 9, 7, 3, 45).getTime()

    expect(formatTime(timestamp)).toBe('09:07:03.045')
    expect(formatDateTime(timestamp)).toBe('2026-08-12 09:07:03.045')
  })

  it('uses a placeholder when the start time is missing or invalid', () => {
    expect(formatTime()).toBe('—')
    expect(formatTime(Number.NaN)).toBe('—')
    expect(formatDateTime()).toBe('—')
  })
})
