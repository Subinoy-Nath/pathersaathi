import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  addCalendarDays,
  formatAdvanceBookingButtonLabel,
  formatAdvanceBookingLimitLabel,
  formatSearchAdvanceLimitError,
  getCalendarDaysAhead,
  isWithinAdvanceBookingWindow,
  normalizeAdvanceBookingDays,
  parseAdvanceBookingDaysInput,
} from '../lib/advanceBooking'

describe('advanceBooking helpers', () => {
  it('parses valid operator inputs including null/empty (unlimited), 0, 2, and 365', () => {
    assert.deepEqual(parseAdvanceBookingDaysInput(null), { valid: true, days: null })
    assert.deepEqual(parseAdvanceBookingDaysInput(''), { valid: true, days: null })
    assert.deepEqual(parseAdvanceBookingDaysInput(undefined), { valid: true, days: null })
    assert.deepEqual(parseAdvanceBookingDaysInput(0), { valid: true, days: 0 })
    assert.deepEqual(parseAdvanceBookingDaysInput('0'), { valid: true, days: 0 })
    assert.deepEqual(parseAdvanceBookingDaysInput(2), { valid: true, days: 2 })
    assert.deepEqual(parseAdvanceBookingDaysInput(' 5 '), { valid: true, days: 5 })
    assert.deepEqual(parseAdvanceBookingDaysInput(365), { valid: true, days: 365 })
  })

  it('rejects invalid operator inputs (negative, fractional, over 365, non-numeric, boolean)', () => {
    assert.equal(parseAdvanceBookingDaysInput(-1).valid, false)
    assert.equal(parseAdvanceBookingDaysInput(366).valid, false)
    assert.equal(parseAdvanceBookingDaysInput(2.5).valid, false)
    assert.equal(parseAdvanceBookingDaysInput('abc').valid, false)
    assert.equal(parseAdvanceBookingDaysInput(true).valid, false)
    assert.equal(parseAdvanceBookingDaysInput(false).valid, false)
  })

  it('normalizes realtime/DB values safely', () => {
    assert.equal(normalizeAdvanceBookingDays(null), null)
    assert.equal(normalizeAdvanceBookingDays(0), 0)
    assert.equal(normalizeAdvanceBookingDays(2), 2)
    assert.equal(normalizeAdvanceBookingDays('2'), 2)
    assert.equal(normalizeAdvanceBookingDays(-2), null)
    assert.equal(normalizeAdvanceBookingDays(400), null)
    assert.equal(normalizeAdvanceBookingDays(true), null)
  })

  it('handles IST date boundaries accurately when enforcing a 2-day advance limit', () => {
    // 2026-12-30 23:30 IST = 2026-12-30 18:00 UTC
    const now = new Date('2026-12-30T18:00:00Z')

    // Same day (Dec 30 IST) -> allowed
    assert.equal(isWithinAdvanceBookingWindow('2026-12-30T18:20:00Z', 2, now).allowed, true)
    // +1 day (Dec 31 IST) -> allowed
    assert.equal(isWithinAdvanceBookingWindow('2026-12-31T03:00:00Z', 2, now).allowed, true)
    // +2 days (Jan 01 2027 IST) -> allowed (even late night Jan 01 23:00 IST = 17:30 UTC)
    assert.equal(isWithinAdvanceBookingWindow('2027-01-01T17:30:00Z', 2, now).allowed, true)
    // +3 days (Jan 02 2027 00:30 IST = Jan 01 2027 19:00 UTC) -> BLOCKED!
    const blocked = isWithinAdvanceBookingWindow('2027-01-01T19:00:00Z', 2, now)
    assert.equal(blocked.allowed, false)
    assert.equal(blocked.daysAhead, 3)
    assert.equal(blocked.maxDateIst, '2027-01-01')
    assert.match(blocked.error || '', /2 days in advance/)
    assert.match(blocked.error || '', /01 Jan 2027/)
  })

  it('enforces same-day-only (0) and unlimited (null) windows', () => {
    const now = new Date('2026-12-30T06:00:00Z') // Dec 30 11:30 IST
    assert.equal(isWithinAdvanceBookingWindow('2026-12-30T12:00:00Z', 0, now).allowed, true)
    const tomorrowSameDayOnly = isWithinAdvanceBookingWindow('2026-12-30T19:00:00Z', 0, now) // Dec 31 00:30 IST
    assert.equal(tomorrowSameDayOnly.allowed, false)
    assert.match(tomorrowSameDayOnly.error || '', /same day only/)

    assert.equal(isWithinAdvanceBookingWindow('2027-06-15T10:00:00Z', null, now).allowed, true)
  })

  it('computes calendar day arithmetic across month and year transitions', () => {
    assert.equal(addCalendarDays('2026-12-30', 2), '2027-01-01')
    assert.equal(getCalendarDaysAhead('2027-01-02', '2026-12-30'), 3)
    assert.equal(getCalendarDaysAhead('2026-12-30', '2026-12-30'), 0)
  })

  it('formats labels and search error messages clearly', () => {
    assert.equal(formatAdvanceBookingLimitLabel(null), 'No limit')
    assert.equal(formatAdvanceBookingLimitLabel(0), 'Same day only')
    assert.equal(formatAdvanceBookingLimitLabel(1), 'Up to 1 day')
    assert.equal(formatAdvanceBookingLimitLabel(2), 'Up to 2 days')

    assert.equal(formatAdvanceBookingButtonLabel(null), 'Select Seats')
    assert.equal(formatAdvanceBookingButtonLabel(0), 'Same Day Only')
    assert.equal(formatAdvanceBookingButtonLabel(2), 'Max 2d Ahead')

    const msg = formatSearchAdvanceLimitError([1, 2], '2026-12-30')
    assert.match(msg, /2 days in advance/)
    assert.match(msg, /01 Jan 2027/)
  })
})
