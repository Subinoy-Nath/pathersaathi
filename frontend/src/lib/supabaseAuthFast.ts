import type { SupabaseClient } from '@supabase/supabase-js'

export interface FastAuthUser {
  id: string
  email?: string
}

// Public ES256 JWK for this Supabase project's asymmetric JWT verification.
// Only used for local signature/expiry verification via getClaims(); falls back to getUser() on refresh/rotation.
const PROJECT_HOST = 'icgfsgeozajvveyfkcqj.supabase.co'
const EMBEDDED_PUBLIC_JWKS = {
  keys: [
    {
      alg: 'ES256',
      crv: 'P-256',
      ext: true,
      key_ops: ['verify'],
      kid: '8c1e5f8f-5073-4835-9682-c003f34dabc6',
      kty: 'EC',
      use: 'sig',
      x: 'jVtfIPMAgfAcaChUpAPluwvFA0FyQpm5qvQ_zIMBDQk',
      y: 'JLMS4_hCtQwlGFnWP6R7BWwiq5WQE-Au-zbhm-22iFI',
    },
  ],
}

function getJwksOption() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
  if (url.includes(PROJECT_HOST)) {
    return { jwks: EMBEDDED_PUBLIC_JWKS }
  }
  return undefined
}

/**
 * Verifies the active Supabase JWT locally via getClaims() in <1ms,
 * falling back to getUser() only when token refresh or key rotation is needed.
 */
export async function getFastAuthUser(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>,
  options?: { allowNetworkFallback?: boolean }
): Promise<FastAuthUser | null> {
  const allowFallback = options?.allowNetworkFallback ?? true

  try {
    const jwksOpt = getJwksOption()
    const { data, error } = await supabase.auth.getClaims(undefined, jwksOpt)
    const claims = data?.claims
    if (!error && claims?.sub) {
      return {
        id: claims.sub,
        email: typeof claims.email === 'string' ? claims.email : undefined,
      }
    }
  } catch {
    // Fall through to getUser() if local claim verification throws
  }

  if (!allowFallback) {
    return null
  }

  const {
    data: { user },
  } = await supabase.auth.getUser()

  return user ? { id: user.id, email: user.email } : null
}
