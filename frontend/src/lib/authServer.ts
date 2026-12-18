import { cache } from 'react'
import { unstable_cache } from 'next/cache'
import { cookies } from 'next/headers'
import { createClient } from '@/utils/supabase/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { getFastAuthUser } from './supabaseAuthFast'

function getCachedRoleByUserId(userId: string) {
  return unstable_cache(
    async (): Promise<string | null> => {
      const admin = createAdminClient()
      if (!admin) return null

      const { data, error } = await admin
        .from('users')
        .select('role')
        .eq('id', userId)
        .single()

      if (error || !data) return null
      return data.role || null
    },
    ['user-role-v1', userId],
    { revalidate: 120, tags: ['user-role', `user-role-${userId}`] }
  )()
}

/**
 * Request-memoized auth user + role lookup.
 * Skips Supabase entirely when no sb-* auth cookie is present, and verifies
 * active JWTs locally via getClaims() + cached role lookup.
 */
export const getCachedAuthSession = cache(async () => {
  const cookieStore = await cookies()
  const hasAuthCookie = cookieStore.getAll().some((c) => c.name.startsWith('sb-'))
  if (!hasAuthCookie) {
    return { user: null, role: null as string | null }
  }

  const supabase = await createClient()
  const fastUser = await getFastAuthUser(supabase)
  if (!fastUser) {
    return { user: null, role: null as string | null }
  }

  let role = await getCachedRoleByUserId(fastUser.id)
  if (role === null) {
    const { data: profile } = await supabase
      .from('users')
      .select('role')
      .eq('id', fastUser.id)
      .single()
    role = profile?.role || null
  }

  return {
    user: fastUser,
    role,
  }
})
