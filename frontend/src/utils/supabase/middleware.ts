import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { getFastAuthUser } from '@/lib/supabaseAuthFast'

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  })

  const pathname = request.nextUrl.pathname
  const isDriverProtected =
    pathname.startsWith('/driver') && !pathname.startsWith('/driver/login')
  const protectedPaths = ['/operator', '/server', '/dashboard', '/profile', '/bookings']
  const isProtected = protectedPaths.some((path) => pathname.startsWith(path))

  const hasAuthCookie = request.cookies
    .getAll()
    .some((cookie) => cookie.name.startsWith('sb-'))

  // Fast path 1: Public routes with no auth cookies need zero Supabase calls
  if (!isProtected && !isDriverProtected && !hasAuthCookie) {
    return supabaseResponse
  }

  // Fast path 2: Protected route with no auth cookie at all -> redirect immediately without calling Supabase
  if ((isProtected || isDriverProtected) && !hasAuthCookie) {
    const url = request.nextUrl.clone()
    url.pathname = isDriverProtected ? '/driver/login' : '/login'
    return NextResponse.redirect(url)
  }

  // Fast path 3: Background Next.js <Link> prefetches with an existing session cookie skip remote Auth
  const isPrefetch =
    request.headers.get('next-router-prefetch') === '1' ||
    request.headers.get('purpose') === 'prefetch'
  if (isPrefetch && hasAuthCookie) {
    return supabaseResponse
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({
            request,
          })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  // Local ES256 JWT verification (<1ms); only falls back to getUser() on expired/rotated tokens
  const user = await getFastAuthUser(supabase, {
    allowNetworkFallback: isProtected || isDriverProtected,
  })

  if (isDriverProtected && !user) {
    const url = request.nextUrl.clone()
    url.pathname = '/driver/login'
    return NextResponse.redirect(url)
  }

  if (isProtected && !user) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    return NextResponse.redirect(url)
  }

  return supabaseResponse
}
