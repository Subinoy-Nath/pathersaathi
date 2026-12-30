import { unstable_cache } from 'next/cache'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { Database } from '@/types/database.types'
import {
  DEFAULT_PLATFORM_SETTINGS,
  normalizePlatformSettings,
  PlatformSettings,
} from './platformSettingsShared'

type PublicLocationRow = Omit<Database['public']['Tables']['locations']['Row'], 'created_by'>
type VehicleRow = Database['public']['Tables']['vehicles']['Row']

function createPublicClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !anonKey) return null

  return createSupabaseClient<Database>(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  })
}

export const getCachedLocations = unstable_cache(
  async (): Promise<PublicLocationRow[]> => {
    const supabase = createPublicClient()
    if (!supabase) return []

    const { data, error } = await supabase
      .from('locations')
      .select('id, name, description, created_at, updated_at, deleted_at')
      .is('deleted_at', null)
      .order('name')

    if (error) {
      console.error('Failed to fetch cached locations:', error.message)
      return []
    }
    return data || []
  },
  ['public-locations-v2'],
  { revalidate: 3600, tags: ['locations'] }
)

export const getCachedActiveVehicles = unstable_cache(
  async (): Promise<VehicleRow[]> => {
    const supabase = createPublicClient()
    if (!supabase) return []

    const { data, error } = await supabase
      .from('vehicles')
      .select('*')
      .is('deleted_at', null)
      .eq('is_active', true)
      .order('name', { ascending: true })

    if (error) {
      console.error('Failed to fetch cached vehicles:', error.message)
      return []
    }

    return (data || []).sort((a, b) =>
      (a.name || '').localeCompare(b.name || '', undefined, {
        numeric: true,
        sensitivity: 'base',
      })
    )
  },
  ['public-active-vehicles-v2'],
  { revalidate: 300, tags: ['vehicles'] }
)

export const getCachedActiveBroadcasts = unstable_cache(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async (): Promise<any[]> => {
    const supabase = createPublicClient()
    if (!supabase) return []

    const nowIso = new Date().toISOString()
    const { data, error } = await supabase
      .from('broadcast_notifications')
      .select(
        `
        id,
        title,
        message,
        severity,
        alert_type,
        starts_at,
        expires_at,
        is_active,
        route_id,
        routes (
          origin:locations!routes_origin_id_fkey ( name ),
          destination:locations!routes_destination_id_fkey ( name )
        ),
        vehicles ( name )
      `
      )
      .eq('is_active', true)
      .lte('starts_at', nowIso)
      .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
      .order('created_at', { ascending: false })

    if (error) {
      console.error('Failed to fetch cached broadcasts:', error.message)
      return []
    }
    return data || []
  },
  ['public-active-broadcasts-v1'],
  { revalidate: 60, tags: ['broadcasts'] }
)

export type PublicFaqRow = Pick<
  Database['public']['Tables']['faqs']['Row'],
  'id' | 'question' | 'answer' | 'display_order'
>

export const getCachedActiveFaqs = unstable_cache(
  async (): Promise<PublicFaqRow[]> => {
    const supabase = createPublicClient()
    if (!supabase) return []

    const { data, error } = await supabase
      .from('faqs')
      .select('id, question, answer, display_order')
      .eq('is_active', true)
      .order('display_order', { ascending: true })
      .order('created_at', { ascending: true })

    if (error) {
      console.error('Failed to fetch cached FAQs:', error.message)
      return []
    }
    return data || []
  },
  ['public-active-faqs-v2'],
  { revalidate: 3600, tags: ['faqs'] }
)

export const getCachedPlatformSettings = unstable_cache(
  async (): Promise<PlatformSettings> => {
    const supabase = createPublicClient()
    if (!supabase) return { ...DEFAULT_PLATFORM_SETTINGS }

    const { data, error } = await supabase
      .from('platform_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle()

    if (error || !data) {
      return { ...DEFAULT_PLATFORM_SETTINGS }
    }

    return normalizePlatformSettings(data)
  },
  ['platform-settings-v1'],
  { revalidate: 120, tags: ['platform-settings'] }
)

/**
 * Queries today's scheduled runs plus any currently active (in_transit/boarding) runs.
 * Excludes paused and cancelled schedules.
 */
export async function fetchTodaySchedulesFresh(
  startIso: string,
  endIso: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<{ data: any[]; error: string | null }> {
  const supabase = createPublicClient()
  if (!supabase) return { data: [], error: null }

  const todayFilter = `and(status.in.(scheduled,boarding,in_transit),departure_time.gte.${startIso},departure_time.lte.${endIso})`
  const activeAnywhereFilter = `status.in.(in_transit,boarding)`

  const { data, error } = await supabase
    .from('schedules')
    .select(
      `
      id,
      departure_time,
      arrival_time,
      available_seats,
      total_seats,
      base_fare,
      status,
      pause_reason,
      station_times,
      vehicles (
        id,
        name,
        registration_number,
        image_url,
        image_urls,
        features
      ),
      routes (
        id,
        distance_km,
        estimated_duration_mins,
        origin:locations!routes_origin_id_fkey ( id, name ),
        destination:locations!routes_destination_id_fkey ( id, name ),
        route_stops ( stop_order, location_id, custom_name, location:locations ( id, name ) )
      )
    `
    )
    .is('deleted_at', null)
    .or(`${todayFilter},${activeAnywhereFilter}`)
    .order('departure_time', { ascending: true })

  if (error) {
    console.error('[fetchTodaySchedulesFresh]', error)
    return { data: [], error: 'Unable to load today’s schedules right now.' }
  }

  return { data: data || [], error: null }
}

/**
 * Cached wrapper for SSR homepage loads (invalidated by updateTag('schedules')).
 */
export const getCachedTodaySchedulesRaw = unstable_cache(
  fetchTodaySchedulesFresh,
  ['public-today-schedules-v6'],
  { revalidate: 10, tags: ['schedules'] }
)

/**
 * Fetches all upcoming whole-bus reservations grouped by YYYY-MM-DD in one tiny query
 * so date switches on the homepage happen instantaneously (0ms) on the client.
 */
export async function fetchUpcomingWholeVehicleReservations(
  fromDate: string
): Promise<Record<string, string[]>> {
  const supabase = createPublicClient()
  if (!supabase) return {}

  const { data, error } = await supabase.rpc('get_upcoming_reserved_whole_vehicles', {
    p_from_date: fromDate,
  })

  if (error || !Array.isArray(data)) {
    if (error) {
      console.error('[fetchUpcomingWholeVehicleReservations]', error)
    }
    return {}
  }

  const map: Record<string, string[]> = {}
  for (const row of data) {
    if (!row.travel_date || !row.vehicle_id) continue
    if (!map[row.travel_date]) {
      map[row.travel_date] = []
    }
    if (!map[row.travel_date].includes(row.vehicle_id)) {
      map[row.travel_date].push(row.vehicle_id)
    }
  }
  return map
}
