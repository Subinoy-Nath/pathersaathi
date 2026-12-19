/**
 * Centralized error sanitizer ensuring raw SQL, PostgreSQL, PostgREST,
 * Supabase schema details, migration filenames, or stack traces are never
 * exposed to end users anywhere on the website.
 *
 * Raw errors are logged server-side via console.error for debugging.
 */

interface ErrorLike {
  code?: string
  message?: string
  details?: string
  hint?: string
  status?: number
}

const SENSITIVE_PATTERNS: RegExp[] = [
  /\bPGRST\d+\b/i,
  /\b(23505|23503|23502|23514|22P02|22003|42P01|42703|42501|42883|40P01|40001|57014|XX000)\b/,
  /\brelation\s+"[^"]+"/i,
  /\bcolumn\s+"[^"]+"/i,
  /\btable\s+"[^"]+"/i,
  /\bschema\s+"[^"]+"/i,
  /\bconstraint\s+"[^"]+"/i,
  /\bfunction\s+public\./i,
  /\bpublic\.[a-z_]+/i,
  /\bauth\.users\b/i,
  /\bviolates\s+[a-z\s-]+constraint\b/i,
  /\bduplicate key value\b/i,
  /\bforeign key\b/i,
  /\bunique constraint\b/i,
  /\bcheck constraint\b/i,
  /\bnot-null constraint\b/i,
  /\bnull value in column\b/i,
  /\binvalid input syntax\b/i,
  /\bsyntax error\b/i,
  /\bpermission denied\b/i,
  /\brow-level security\b/i,
  /\bschema cache\b/i,
  /\bcould not find the (function|table|column)\b/i,
  /\bpostgrest\b/i,
  /\bpostgres(ql)?\b/i,
  /\bsupabase\b/i,
  /\bplpgsql\b/i,
  /\bmigration\b/i,
  /\b202\d{11}_[a-z0-9_]+\.sql\b/i,
  /\bservice_role\b/i,
  /\bSUPABASE_SERVICE_ROLE_KEY\b/i,
  /\bJWT\b/,
  /\bECONNREFUSED\b/i,
  /\bSERVER ERROR:/i,
  /\bdeadlock detected\b/i,
  /\bstatement timeout\b/i,
]

const PG_CODE_MESSAGES: Record<string, string> = {
  '23505': 'This record already exists. Please use a different value.',
  '23503': 'This item is linked to another record that is no longer available.',
  '23502': 'Some required information is missing. Please check the form and try again.',
  '23514': 'One or more values are invalid. Please check your entries and try again.',
  '22P02': 'One or more fields have an invalid format. Please check and try again.',
  '22003': 'A number you entered is outside the allowed range.',
  '42501': 'You do not have permission to perform this action.',
  'PGRST116': 'The requested record could not be found.',
  '40P01': 'Another request was updating this data at the same time. Please try again.',
  '40001': 'Another request was updating this data at the same time. Please try again.',
  '57014': 'The request took too long to complete. Please try again.',
}

function asErrorLike(error: unknown): ErrorLike {
  if (error && typeof error === 'object') {
    return error as ErrorLike
  }
  if (typeof error === 'string') {
    return { message: error }
  }
  return {}
}

/**
 * Returns true when a message looks like internal SQL, database schema,
 * Supabase/PostgREST diagnostics, or infrastructure details.
 */
export function isSensitiveErrorText(text: string | null | undefined): boolean {
  if (!text) return false
  return SENSITIVE_PATTERNS.some((pattern) => pattern.test(text))
}

/**
 * Logs the raw error internally and returns a safe, user-friendly message.
 * Never leaks SQL, table names, constraint names, or RPC internals to users.
 */
export function getSafeErrorMessage(
  error: unknown,
  fallback: string,
  context?: string
): string {
  if (error) {
    if (context) {
      console.error(`[${context}]`, error)
    } else {
      console.error(error)
    }
  }

  const err = asErrorLike(error)
  if (err.code && PG_CODE_MESSAGES[err.code]) {
    return PG_CODE_MESSAGES[err.code]
  }

  return fallback
}

/**
 * Maps Supabase Auth errors to clear, user-friendly messages without exposing
 * internal auth backend details or SQL errors.
 */
export function getSafeAuthErrorMessage(
  error: unknown,
  fallback: string,
  context?: string
): string {
  if (error) {
    if (context) {
      console.error(`[${context}]`, error)
    } else {
      console.error(error)
    }
  }

  const err = asErrorLike(error)
  const msg = (err.message || '').toLowerCase()

  if (!msg || isSensitiveErrorText(err.message)) {
    return fallback
  }

  if (msg.includes('invalid login credentials') || msg.includes('invalid credentials')) {
    return 'Invalid email/phone or password. Please try again.'
  }
  if (msg.includes('email not confirmed')) {
    return 'Please verify your email address before logging in. Check your inbox and spam folder.'
  }
  if (msg.includes('email or phone') && (msg.includes('already exists') || msg.includes('duplicate'))) {
    return 'An account with this email or phone number already exists. Please log in instead.'
  }
  if (
    msg.includes('user already registered') ||
    msg.includes('already been registered') ||
    msg.includes('already exists') ||
    msg.includes('email_exists')
  ) {
    return 'An account with this email already exists. Please log in instead.'
  }
  if (msg.includes('same password') || msg.includes('should be different from the old')) {
    return 'Please choose a password different from your current password.'
  }
  if (msg.includes('password') && (msg.includes('short') || msg.includes('least') || msg.includes('weak'))) {
    return 'Password is too weak. Please use at least 8 characters with a mix of letters and numbers.'
  }
  if (msg.includes('rate limit') || msg.includes('too many requests') || err.status === 429) {
    return 'Too many attempts. Please wait a minute and try again.'
  }
  if (
    msg.includes('expired') ||
    msg.includes('invalid token') ||
    msg.includes('otp') ||
    msg.includes('invalid_grant') ||
    msg.includes('bad_code_verifier')
  ) {
    return 'This link has expired or is invalid. Please request a new one.'
  }
  if (msg.includes('email address') && msg.includes('invalid')) {
    return 'Please enter a valid email address.'
  }
  if (msg.includes('fetch failed') || msg.includes('network')) {
    return 'Unable to connect right now. Please check your internet connection and try again.'
  }
  if (msg.includes('user not found')) {
    return 'No account found with those details.'
  }

  return fallback
}

/**
 * Sanitizes freeform message text (such as URL query params or RPC JSON messages)
 * before rendering it on screen.
 */
export function sanitizeUserFacingMessage(
  raw: string | null | undefined,
  fallback: string
): string {
  if (!raw || !raw.trim()) return fallback
  if (isSensitiveErrorText(raw)) return fallback
  return raw.trim()
}
