import { createAdminClient } from '@/utils/supabase/admin'

export interface UniqueCheckInput {
  email?: string | null
  phoneNumber?: string | null
  excludeUserId?: string | null
}

export interface UniqueCheckResult {
  emailTaken: boolean
  phoneTaken: boolean
}

/**
 * Server-only check verifying that an email and/or normalized Indian phone number
 * is not already assigned to another active (non-deleted) user in public.users.
 * Returns only booleans so no other user's personal information is ever exposed.
 */
export async function checkUniqueEmailAndPhone({
  email,
  phoneNumber,
  excludeUserId,
}: UniqueCheckInput): Promise<UniqueCheckResult> {
  const admin = createAdminClient()
  if (!admin) {
    return { emailTaken: false, phoneTaken: false }
  }

  const normalizedEmail = email ? email.trim().toLowerCase() : ''
  const normalizedPhone = phoneNumber ? phoneNumber.trim() : ''

  const [emailRes, phoneRes] = await Promise.all([
    normalizedEmail
      ? (() => {
          let q = admin
            .from('users')
            .select('id')
            .ilike('email', normalizedEmail)
            .is('deleted_at', null)
            .limit(1)
          if (excludeUserId) {
            q = q.neq('id', excludeUserId)
          }
          return q
        })()
      : Promise.resolve({ data: null, error: null }),
    normalizedPhone
      ? (() => {
          let q = admin
            .from('users')
            .select('id')
            .eq('phone_number', normalizedPhone)
            .is('deleted_at', null)
            .limit(1)
          if (excludeUserId) {
            q = q.neq('id', excludeUserId)
          }
          return q
        })()
      : Promise.resolve({ data: null, error: null }),
  ])

  if (emailRes.error) {
    console.error('[checkUniqueEmailAndPhone:email]', emailRes.error)
  }
  if (phoneRes.error) {
    console.error('[checkUniqueEmailAndPhone:phone]', phoneRes.error)
  }

  return {
    emailTaken: Boolean(emailRes.data && emailRes.data.length > 0),
    phoneTaken: Boolean(phoneRes.data && phoneRes.data.length > 0),
  }
}
