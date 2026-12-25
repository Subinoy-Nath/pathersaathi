import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import FleetClient from './FleetClient'
import { getCachedAuthSession } from '@/lib/authServer'
import { getCachedLocations } from '@/lib/cachedPublicData'

export const dynamic = 'force-dynamic'

export default async function FleetPage() {
  const supabase = await createClient()

  // 1. Verify identity and role server-side (memoized with PlatformShell)
  const { user, role } = await getCachedAuthSession()
  if (!user) {
    redirect('/login')
  }

  if (role !== 'operator') {
    redirect('/')
  }

  // 2. Fetch profile, vehicles, routes, cached locations, drivers, and templates in parallel
  const [
    { data: profile },
    { data: rawVehicles },
    { data: ownedRoutesRaw },
    { data: globalRoutesRaw },
    locations,
    { data: ownedLocationsRaw },
    { data: rawDrivers },
    { data: templatesData },
    allStopsResult,
  ] = await Promise.all([
    supabase
      .from('users')
      .select('name, role, verification_status, ban_reason')
      .eq('id', user.id)
      .single(),
    supabase
      .from('vehicles')
      .select('*')
      .eq('owner_id', user.id)
      .is('deleted_at', null)
      .order('name', { ascending: true }),
    supabase
      .from('routes')
      .select(`
        id,
        origin_id,
        destination_id,
        distance_km,
        estimated_duration_mins,
        is_active,
        owner_id,
        origin:locations!routes_origin_id_fkey ( name ),
        destination:locations!routes_destination_id_fkey ( name )
      `)
      .eq('owner_id', user.id)
      .is('deleted_at', null)
      .order('created_at', { ascending: false }),
    supabase
      .from('routes')
      .select(`
        id,
        origin_id,
        destination_id,
        distance_km,
        estimated_duration_mins,
        is_active,
        owner_id,
        origin:locations!routes_origin_id_fkey ( name ),
        destination:locations!routes_destination_id_fkey ( name )
      `)
      .is('owner_id', null)
      .is('deleted_at', null)
      .eq('is_active', true),
    getCachedLocations(),
    supabase
      .from('locations')
      .select('id')
      .eq('created_by', user.id)
      .is('deleted_at', null),
    supabase
      .from('users')
      .select('id, name, phone_number, email, verification_status')
      .eq('role', 'driver')
      .eq('operator_id', user.id)
      .is('deleted_at', null)
      .order('name', { ascending: true }),
    supabase
      .from('recurring_schedule_templates')
      .select(`
        id,
        operator_id,
        vehicle_id,
        route_id,
        default_driver_id,
        departure_time,
        estimated_duration_mins,
        days_of_week,
        base_fare,
        total_seats,
        is_paused,
        pause_reason,
        paused_until,
        station_times,
        created_at,
        vehicles ( name, registration_number, capacity_seats ),
        routes (
          origin:locations!routes_origin_id_fkey ( name ),
          destination:locations!routes_destination_id_fkey ( name )
        ),
        default_driver:users!recurring_schedule_templates_default_driver_id_fkey ( id, name, phone_number, role )
      `)
      .eq('operator_id', user.id)
      .is('deleted_at', null)
      .order('created_at', { ascending: false }),
    supabase
      .from('route_stops')
      .select('id, route_id, location_id, custom_name, stop_order, locations ( name )')
      .order('stop_order', { ascending: true })
      .then(
        (res) => res,
        () => ({ data: null })
      ),
  ])

  if (profile?.verification_status === 'suspended') {
    return (
      <div className="p-8 text-center min-h-screen bg-[#f8fafb] flex flex-col justify-center items-center pt-20">
        <div className="glass-card max-w-lg w-full p-8 rounded-2xl border border-red-200 bg-white shadow-xl space-y-4">
          <div className="w-16 h-16 rounded-full bg-red-100 text-red-600 flex items-center justify-center mx-auto">
            <span className="material-symbols-outlined text-4xl">block</span>
          </div>
          <h1 className="text-2xl font-bold text-red-700">Account Temporarily Suspended</h1>
          <p className="text-[#3f4945] text-sm leading-relaxed">
            Your operator account has been temporarily suspended by the server administrator. Fleet management is disabled and your buses and upcoming departures are paused until resumed.
          </p>
          {profile.ban_reason && (
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 text-left">
              <strong className="font-bold">Reason:</strong> {profile.ban_reason}
            </div>
          )}
          <p className="text-xs text-[#707975]">
            Please contact <span className="font-semibold text-[#00342b]">support@pathersaathi.in</span> to resolve this and resume operations.
          </p>
          <Link href="/" className="inline-block mt-2 bg-[#00342b] text-white px-6 py-2.5 rounded-xl font-semibold text-sm hover:bg-[#004d40] transition">
            Return Home
          </Link>
        </div>
      </div>
    )
  }

  const vehicles = (rawVehicles || []).sort((a, b) =>
    (a.name || '').localeCompare(b.name || '', undefined, { numeric: true, sensitivity: 'base' })
  )
  const drivers = rawDrivers || []

  // Group route_stops by route_id
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const stopsMap: Record<string, any[]> = {}
  if (allStopsResult?.data) {
    for (const stop of allStopsResult.data) {
      if (!stopsMap[stop.route_id]) stopsMap[stop.route_id] = []
      stopsMap[stop.route_id].push(stop)
    }
  }

  // 5. Merge stops back onto routes
  const ownedRoutes = (ownedRoutesRaw || []).map(r => ({
    ...r,
    route_stops: stopsMap[r.id] || [],
  }))
  const globalRoutes = (globalRoutesRaw || []).map(r => ({
    ...r,
    route_stops: stopsMap[r.id] || [],
  }))

  // 7. Fetch concrete schedules for operator's vehicles
  const vehicleIds = vehicles?.map(v => v.id) || []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let schedules: any[] = []

  const todayIstStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
  const startOfTodayIstIso = new Date(`${todayIstStr}T00:00:00+05:30`).toISOString()

  if (vehicleIds.length > 0) {
    const { data: schedulesData } = await supabase
      .from('schedules')
      .select(`
        id,
        departure_time,
        arrival_time,
        total_seats,
        available_seats,
        base_fare,
        status,
        pause_reason,
        cancelled_at,
        cancelled_by,
        template_id,
        vehicle_id,
        route_id,
        driver_id,
        station_times,
        vehicles ( name, registration_number ),
        routes (
          origin:locations!routes_origin_id_fkey ( name ),
          destination:locations!routes_destination_id_fkey ( name )
        ),
        recurring_schedule_templates ( days_of_week ),
        driver:users!schedules_driver_id_fkey ( id, name, phone_number, role )
      `)
      .in('vehicle_id', vehicleIds)
      .is('deleted_at', null)
      .or(`departure_time.gte.${startOfTodayIstIso},status.eq.in_transit`)
      .order('departure_time', { ascending: true })
      .limit(500)

    if (schedulesData) {
      schedules = schedulesData
    }
  }

  const allRoutes = [...(ownedRoutes || []), ...(globalRoutes || [])]

  return (
    <div className="bg-[#f8fafb] text-[#191c1d] min-h-screen pt-20">
      <div className="flex min-h-[calc(100vh-80px)]">
        {/* Sidebar Navigation (Desktop) */}
        <aside className="hidden md:flex flex-col sticky top-20 h-[calc(100vh-80px)] overflow-y-auto w-64 lg:w-72 shrink-0 bg-white p-4 space-y-4 border-r border-[#bfc9c4]/20 shadow-sm z-10">
          <div className="flex flex-col gap-1 p-4 bg-[#f2f4f5] rounded-xl mb-4">
            <span className="text-xl font-bold text-[#00342b] capitalize">{profile?.role || role}</span>
            <span className="text-sm font-semibold text-[#3f4945]">Pather Saathi Partner</span>
          </div>
          <nav className="flex flex-col space-y-1">
            <Link href="/operator" className="flex items-center gap-3 px-4 py-3 text-[#3f4945] hover:bg-[#e6e8e9] rounded-lg hover:translate-x-1 duration-300">
              <span className="material-symbols-outlined">dashboard</span>
              <span className="text-sm">Dashboard</span>
            </Link>
            <Link href="/operator/fleet" className="flex items-center gap-3 px-4 py-3 bg-[#00affe] text-[#003f5f] rounded-lg font-bold transition-all ease-in-out">
              <span className="material-symbols-outlined">directions_bus</span>
              <span className="text-sm">Fleet Monitoring</span>
            </Link>
            <Link href="/operator" className="flex items-center gap-3 px-4 py-3 text-[#3f4945] hover:bg-[#e6e8e9] rounded-lg hover:translate-x-1 duration-300">
              <span className="material-symbols-outlined">receipt_long</span>
              <span className="text-sm">Bookings & Ledgers</span>
            </Link>
          </nav>
        </aside>

        {/* Main Content Area */}
        <main className="flex-1 min-w-0 p-4 md:p-6 lg:p-8 space-y-8 pb-32 md:pb-12">
          {/* Mobile Profile Card */}
          <div className="md:hidden flex flex-col gap-1 p-5 bg-gradient-to-r from-[#00342b] to-[#004d40] rounded-xl shadow-lg text-white mb-2">
            <span className="text-xl font-bold capitalize">{profile?.role}</span>
            <span className="text-sm font-medium text-[#afefdd]">Pather Saathi Partner</span>
          </div>

          {/* Header Section */}
          <header className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div>
              <h1 className="text-3xl lg:text-4xl font-bold text-[#00342b]">Fleet Operations Cockpit</h1>
              <p className="text-base font-medium text-[#3f4945] mt-1">Manage vehicles, routes, recurring templates, and daily departure runs</p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link href="/operator" className="glass-card flex items-center gap-2 px-6 py-2.5 rounded-xl text-[#00342b] border border-[#00342b]/10 hover:bg-[#004d40]/5 transition-all">
                <span className="material-symbols-outlined text-[20px]">arrow_back</span>
                <span className="font-semibold text-sm">Dashboard</span>
              </Link>
            </div>
          </header>

          <FleetClient
            vehicles={vehicles || []}
            ownedRoutes={ownedRoutes || []}
            globalRoutes={globalRoutes || []}
            allRoutes={allRoutes}
            locations={locations || []}
            ownedLocationIds={(ownedLocationsRaw || []).map((l) => l.id)}
            templates={templatesData || []}
            schedules={schedules}
            drivers={drivers}
            isVerified={profile?.verification_status === 'verified'}
            todayIstStr={todayIstStr}
          />
        </main>
      </div>
    </div>
  )
}
