/**
 * Shared runtime input validation helpers protecting server actions, RPC calls,
 * and PostgREST filters against malformed input, SQL injection attempts, and
 * filter-expression injection.
 */

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const CONTROL_CHARS_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim())
}

/**
 * Validates strict YYYY-MM-DD format AND verifies it represents a real calendar date.
 */
export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (!ISO_DATE_REGEX.test(trimmed)) return false

  const [yearStr, monthStr, dayStr] = trimmed.split('-')
  const year = Number(yearStr)
  const month = Number(monthStr)
  const day = Number(dayStr)
  if (month < 1 || month > 12 || day < 1 || day > 31) return false

  const dt = new Date(Date.UTC(year, month - 1, day))
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  )
}

export function isValidEmail(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > 254) return false
  return EMAIL_REGEX.test(trimmed)
}

export function isValidIntInRange(
  value: unknown,
  min: number,
  max: number
): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

/**
 * Filters a list of IDs strictly to valid UUIDs before use inside PostgREST
 * `.or(...)` / `.in.(...)` filter strings, eliminating filter-syntax injection.
 */
export function sanitizeFilterUuids(ids: unknown[]): string[] {
  return ids.filter(isValidUuid).map((id) => id.trim())
}

/**
 * Trims, strips null bytes / ASCII control characters, and caps length for text fields.
 */
export function sanitizePlainText(
  value: unknown,
  maxLength: number
): string {
  if (typeof value !== 'string') return ''
  return value.replace(CONTROL_CHARS_REGEX, '').trim().slice(0, maxLength)
}
