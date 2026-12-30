export const MIN_ADVANCE_BOOKING_DAYS = 0
export const MAX_ADVANCE_BOOKING_DAYS = 365

/**
 * Normalizes a nullable advance_booking_days value coming from DB/realtime payloads.
 * Returns null when unlimited, or an integer in [0, 365] when constrained.
 */
export function normalizeAdvanceBookingDays(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'boolean') return null
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(num) || num < MIN_ADVANCE_BOOKING_DAYS || num > MAX_ADVANCE_BOOKING_DAYS) {
    return null
  }
  return num
}

/**
 * Validates operator input for advance_booking_days.
 * Accepts null (no limit) or an integer between 0 and 365 (inclusive).
 */
export function parseAdvanceBookingDaysInput(
  value: unknown
): { valid: true; days: number | null } | { valid: false; error: string } {
  if (value === null || value === undefined || value === '') {
    return { valid: true, days: null }
  }
  if (typeof value === 'boolean') {
    return {
      valid: false,
      error: `Advance booking limit must be a whole number between ${MIN_ADVANCE_BOOKING_DAYS} and ${MAX_ADVANCE_BOOKING_DAYS} days, or no limit.`,
    }
  }
  const trimmed = typeof value === 'string' ? value.trim() : value
  if (trimmed === '') {
    return { valid: true, days: null }
  }
  const num = typeof trimmed === 'number' ? trimmed : Number(trimmed)
  if (!Number.isFinite(num) || !Number.isInteger(num)) {
    return { valid: false, error: 'Advance booking limit must be a whole number of days.' }
  }
  if (num < MIN_ADVANCE_BOOKING_DAYS || num > MAX_ADVANCE_BOOKING_DAYS) {
    return {
      valid: false,
      error: `Advance booking limit must be between ${MIN_ADVANCE_BOOKING_DAYS} (same day) and ${MAX_ADVANCE_BOOKING_DAYS} days.`,
    }
  }
  return { valid: true, days: num }
}

/**
 * Returns YYYY-MM-DD in Asia/Kolkata (IST) for the given Date or ISO timestamp.
 */
export function getIstDateString(input: Date | string): string | null {
  const dt = typeof input === 'string' ? new Date(input) : input
  if (isNaN(dt.getTime())) return null
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(dt)
}

/**
 * Adds whole calendar days to a YYYY-MM-DD date string safely (UTC math, no DST drift).
 */
export function addCalendarDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

/**
 * Computes whole calendar day difference (targetIsoDate - todayIsoDate).
 */
export function getCalendarDaysAhead(targetIsoDate: string, todayIsoDate: string): number {
  const [ty, tm, td] = targetIsoDate.split('-').map(Number)
  const [oy, om, od] = todayIsoDate.split('-').map(Number)
  const targetMs = Date.UTC(ty, tm - 1, td)
  const todayMs = Date.UTC(oy, om - 1, od)
  return Math.round((targetMs - todayMs) / (24 * 60 * 60 * 1000))
}

/**
 * Formats YYYY-MM-DD as e.g. "01 Jan 2027".
 */
export function formatIstDisplayDate(isoDate: string): string {
  const dt = new Date(`${isoDate}T00:00:00+05:30`)
  if (isNaN(dt.getTime())) return isoDate
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).format(dt)
}

/**
 * Human-readable badge label for operator UI.
 */
export function formatAdvanceBookingLimitLabel(days: number | null | undefined): string {
  const normalized = normalizeAdvanceBookingDays(days)
  if (normalized === null) return 'No limit'
  if (normalized === 0) return 'Same day only'
  if (normalized === 1) return 'Up to 1 day'
  return `Up to ${normalized} days`
}

/**
 * Short button/pill label when a bus is outside its advance booking window.
 */
export function formatAdvanceBookingButtonLabel(days: number | null | undefined): string {
  const normalized = normalizeAdvanceBookingDays(days)
  if (normalized === null) return 'Select Seats'
  if (normalized === 0) return 'Same Day Only'
  return `Max ${normalized}d Ahead`
}

/**
 * Checks whether a schedule departure timestamp is within the vehicle's advance booking window (IST).
 */
export function isWithinAdvanceBookingWindow(
  departureIso: string,
  advanceBookingDays: number | null | undefined,
  now: Date = new Date()
): {
  allowed: boolean
  limitDays: number | null
  maxDateIst: string | null
  departureDateIst: string | null
  daysAhead: number | null
  error?: string
} {
  const limitDays = normalizeAdvanceBookingDays(advanceBookingDays)
  if (limitDays === null) {
    return {
      allowed: true,
      limitDays: null,
      maxDateIst: null,
      departureDateIst: getIstDateString(departureIso),
      daysAhead: null,
    }
  }

  const todayIst = getIstDateString(now)
  const departureDateIst = getIstDateString(departureIso)
  if (!todayIst || !departureDateIst) {
    return {
      allowed: true,
      limitDays,
      maxDateIst: todayIst ? addCalendarDays(todayIst, limitDays) : null,
      departureDateIst,
      daysAhead: null,
    }
  }

  const daysAhead = getCalendarDaysAhead(departureDateIst, todayIst)
  const maxDateIst = addCalendarDays(todayIst, limitDays)

  if (daysAhead > limitDays) {
    const phrase =
      limitDays === 0
        ? 'same day only'
        : limitDays === 1
          ? '1 day in advance'
          : `${limitDays} days in advance`
    return {
      allowed: false,
      limitDays,
      maxDateIst,
      departureDateIst,
      daysAhead,
      error: `Advance seat booking for this bus is limited to ${phrase} (available up to ${formatIstDisplayDate(maxDateIst)}).`,
    }
  }

  return {
    allowed: true,
    limitDays,
    maxDateIst,
    departureDateIst,
    daysAhead,
  }
}

/**
 * Formats an error message when all buses matching a customer search exceed their advance booking limit.
 */
export function formatSearchAdvanceLimitError(
  limits: Array<number | null | undefined>,
  todayIst: string
): string {
  const numericLimits = limits
    .map((l) => normalizeAdvanceBookingDays(l))
    .filter((l): l is number => l !== null)

  if (numericLimits.length === 0) {
    return 'Advance seat booking is currently not open for this date yet.'
  }

  const maxLimit = Math.max(...numericLimits)
  const maxDateDisplay = formatIstDisplayDate(addCalendarDays(todayIst, maxLimit))
  const phrase =
    maxLimit === 0
      ? 'same day only'
      : maxLimit === 1
        ? '1 day in advance'
        : `${maxLimit} days in advance`

  return `Advance seat booking for buses on this route is limited to ${phrase}. Please choose a travel date up to ${maxDateDisplay}.`
}
