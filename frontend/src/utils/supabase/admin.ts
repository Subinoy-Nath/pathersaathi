import { createClient } from '@supabase/supabase-js'
import { Database } from '@/types/database.types'

/**
 * Server-only Supabase Admin client using the Service Role Key.
 * Returns null if SUPABASE_SERVICE_ROLE_KEY is not configured in the environment.
 */
export function createAdminClient() {
  if (typeof window !== 'undefined') {
    throw new Error('createAdminClient must only be called on the server.')
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!url || !serviceRoleKey) {
    return null
  }

  return createClient<Database>(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  })
}
