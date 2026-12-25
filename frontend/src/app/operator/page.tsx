import { cookies } from 'next/headers'
import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import OperatorBookingsSection, { OperatorBookingRow } from '@/components/operator/OperatorBookingsSection'
import LiveBookingsRefresher from '@/components/LiveBookingsRefresher'
import OperatorVehicleImageSlider from '@/components/operator/OperatorVehicleImageSlider'
import { getVehicleImages } from '@/lib/vehicleImages'
import { getCachedAuthSession } from '@/lib/authServer'
import { sanitizeFilterUuids } from '@/lib/inputValidation'

export const dynamic = 'force-dynamic'

export default async function OperatorDashboard() {
  const supabase = await createClient()
  const todayIstStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
  const [ty, tm, td] = todayIstStr.split('-').map(Number)
  const cutoffYear = tm === 1 ? ty - 1 : ty
  const cutoffMonth = tm === 1 ? 12 : tm - 1
  const cutoffDay = Math.min(td, new Date(Date.UTC(cutoffYear, cutoffMonth, 0)).getUTCDate())
  const oneMonthAgoIstStr = `${cutoffYear}-${String(cutoffMonth).padStart(2, '0')}-${String(cutoffDay).padStart(2, '0')}`

  // Authenticate user (request-memoized across PlatformShell & page)
  const { user } = await getCachedAuthSession()
  if (!user) {
    redirect('/login')
  }

  // Get user profile and vehicles in parallel
  const [{ data: profile, error: profileError }, { data: vehicles }] = await Promise.all([
    supabase.from('users').select('*').eq('id', user.id).single(),
    supabase.from('vehicles').select('*').eq('owner_id', user.id).is('deleted_at', null),
  ])

  if (profileError || profile?.role !== 'operator') {
    return (
      <div className="p-8 text-center min-h-screen bg-[#f8fafb] flex flex-col justify-center items-center">
        <h1 className="text-3xl font-bold text-red-600 mb-4">Unauthorized</h1>
        <p className="text-[#3f4945] text-lg">Only verified operators can access this dashboard.</p>
        <Link href="/" className="mt-8 bg-black text-white px-6 py-3 rounded-lg font-semibold hover:bg-gray-800 transition">
          Return Home
        </Link>
      </div>
    )
  }

  if (profile.verification_status === 'suspended') {
    return (
      <div className="p-8 text-center min-h-screen bg-[#f8fafb] flex flex-col justify-center items-center pt-20">
        <div className="glass-card max-w-lg w-full p-8 rounded-2xl border border-red-200 bg-white shadow-xl space-y-4">
          <div className="w-16 h-16 rounded-full bg-red-100 text-red-600 flex items-center justify-center mx-auto">
            <span className="material-symbols-outlined text-4xl">block</span>
          </div>
          <h1 className="text-2xl font-bold text-red-700">Account Temporarily Suspended</h1>
          <p className="text-[#3f4945] text-sm leading-relaxed">
            Your operator account has been temporarily suspended by the server administrator. Your buses, routes, templates, and upcoming departures are currently paused and hidden from passengers.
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

  const vehicleIds = vehicles?.map(v => v.id) || []

  // To get bookings for this operator, we need bookings that either:
  // 1. Point to a schedule for one of their vehicles
  // 2. Or point directly to their vehicles via booking_vehicles (whole vehicle)

  // We first need to get schedules for these vehicles
  const { data: schedules } = await supabase
    .from('schedules')
    .select('id')
    .in('vehicle_id', vehicleIds)
    .is('deleted_at', null)

  const scheduleIds = schedules?.map(s => s.id) || []

  // We also get bookings directly associated via booking_vehicles
  const { data: bookingVehicles } = await supabase
    .from('booking_vehicles')
    .select('booking_id')
    .in('vehicle_id', vehicleIds)
    .is('deleted_at', null)

  const bvBookingIds = bookingVehicles?.map(bv => bv.booking_id) || []

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let bookings: any[] = []

  if (scheduleIds.length > 0 || bvBookingIds.length > 0) {
    let query = supabase
      .from('bookings')
      .select(`
        id,
        booking_reference,
        booking_type,
        status,
        travel_date,
        occasion,
        contact_phone,
        seats_requested,
        seat_numbers,
        updated_at,
        users!bookings_customer_id_fkey ( name, phone_number ),
        schedules (
          departure_time,
          vehicles ( id, name, registration_number ),
          routes (
            origin:locations!routes_origin_id_fkey ( name ),
            destination:locations!routes_destination_id_fkey ( name )
          )
        ),
        booking_vehicles (
          vehicles ( name, registration_number, owner_id )
        )
      `)
      .is('deleted_at', null)
      .gte('travel_date', oneMonthAgoIstStr)
      .order('created_at', { ascending: false })
      .limit(200)

    // Construct the OR filter for schedule_id OR id in bvBookingIds
    // NOTE: PostgREST in.() with UUIDs requires each value to be double-quoted
    const safeScheduleIds = sanitizeFilterUuids(scheduleIds)
    const safeBvBookingIds = sanitizeFilterUuids(bvBookingIds)
    if (safeScheduleIds.length > 0 && safeBvBookingIds.length > 0) {
      const schedPart = `schedule_id.in.(${safeScheduleIds.map(id => `"${id}"`).join(',')})`
      const bvPart = `id.in.(${safeBvBookingIds.map(id => `"${id}"`).join(',')})`
      query = query.or(`${schedPart},${bvPart}`)
    } else if (safeScheduleIds.length > 0) {
      query = query.in('schedule_id', safeScheduleIds)
    } else if (safeBvBookingIds.length > 0) {
      query = query.in('id', safeBvBookingIds)
    }

    const { data: bookingsData, error } = await query

    if (bookingsData && !error) {
      bookings = bookingsData
    } else {
      // PostgrestError has non-enumerable props — log them explicitly to avoid "{}" in console
      console.error('[OperatorDashboard] Bookings query failed:', error?.message, '| code:', error?.code, '| details:', error?.details)
    }
  }

  // Filter out cleared bookings based on cookie
  const cookieStore = await cookies()
  const clearedTimeStr = cookieStore.get('operator_cleared_time')?.value
  const clearedTime = clearedTimeStr ? parseInt(clearedTimeStr) : 0

  if (clearedTime > 0) {
    bookings = bookings.filter(b => {
      if (b.status === 'rejected' || b.status === 'cancelled') {
        const updatedTime = new Date(b.updated_at).getTime()
        if (updatedTime <= clearedTime) return false
      }
      return true
    })
  }

  return (
    <div className="bg-[#f8fafb] text-[#191c1d] min-h-screen pt-20">
      <div className="flex min-h-[calc(100vh-80px)]">
        {/* Sidebar Navigation (Desktop) */}
        <aside className="hidden md:flex flex-col sticky top-20 h-[calc(100vh-80px)] overflow-y-auto w-80 bg-white p-4 space-y-4 border-r border-[#bfc9c4]/20 shadow-sm z-10">
          <div className="flex flex-col gap-1 p-4 bg-[#f2f4f5] rounded-xl mb-4">
            <span className="text-xl font-bold text-[#00342b] capitalize">{profile.role}</span>
            <span className="text-sm font-semibold text-[#3f4945]">Pather Saathi Partner</span>
          </div>
          <nav className="flex flex-col space-y-1">
            <Link href="/operator" className="flex items-center gap-3 px-4 py-3 bg-[#00affe] text-[#003f5f] rounded-lg font-bold transition-all ease-in-out">
              <span className="material-symbols-outlined">dashboard</span>
              <span className="text-sm">Dashboard</span>
            </Link>
            <Link href="/operator/fleet" className="flex items-center gap-3 px-4 py-3 text-[#3f4945] hover:bg-[#e6e8e9] rounded-lg hover:translate-x-1 duration-300">
              <span className="material-symbols-outlined">directions_bus</span>
              <span className="text-sm">Fleet Monitoring</span>
            </Link>
            <a href="#" className="flex items-center gap-3 px-4 py-3 text-[#3f4945] hover:bg-[#e6e8e9] rounded-lg hover:translate-x-1 duration-300">
              <span className="material-symbols-outlined">receipt_long</span>
              <span className="text-sm">Booking Ledger</span>
            </a>
          </nav>
        </aside>

        {/* Main Content Area */}
        <main className="flex-1 min-w-0 p-4 md:p-8 space-y-8">
          <LiveBookingsRefresher />

          {/* Header Section */}
          <header className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div>
              <h1 className="text-3xl lg:text-4xl font-bold text-[#00342b]">Operator Dashboard</h1>
              <p className="text-base font-medium text-[#3f4945] mt-1">Welcome back, <span className="font-bold text-[#00342b]">{profile.name}</span></p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link href="/" className="glass-card flex items-center gap-2 px-6 py-2.5 rounded-xl text-[#00342b] border border-[#00342b]/10 hover:bg-[#004d40]/5 transition-all">
                <span className="material-symbols-outlined text-[20px]">visibility</span>
                <span className="font-semibold text-sm">Live Site</span>
              </Link>
              <Link href="/operator/fleet" className="bg-gradient-to-r from-[#004d40] to-[#00affe] text-white px-8 py-2.5 rounded-xl font-bold shadow-lg hover:shadow-xl hover:scale-[1.02] active:scale-95 transition-all">
                Manage Fleet
              </Link>
            </div>
          </header>

          {/* Your Fleet Section */}
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <h2 className="text-xl font-bold text-[#00342b]">Your Fleet</h2>
                <span className="bg-[#00affe] text-[#003f5f] px-3 py-0.5 rounded-full text-xs font-bold">{vehicles?.length || 0} Vehicles</span>
              </div>
              <Link href="/operator/fleet" className="text-[#006493] font-semibold text-sm hover:underline transition-all">View All Vehicles</Link>
            </div>

            {(!vehicles || vehicles.length === 0) ? (
              <div className="glass-card electric-glow border border-[#00affe]/30 p-10 rounded-xl flex flex-col items-center justify-center gap-4 text-[#3f4945] hover:bg-[#f8fafb] transition-colors group shadow-sm">
                <div className="w-20 h-20 rounded-full bg-gradient-to-br from-[#00affe]/20 to-[#004d40]/20 flex items-center justify-center group-hover:scale-110 group-hover:rotate-12 transition-transform duration-300">
                  <span className="material-symbols-outlined text-[48px] text-[#006493]">add_circle</span>
                </div>
                <span className="font-bold text-xl text-[#00342b]">Add New Vehicle</span>
                <p className="text-sm text-center max-w-sm mb-2 text-[#3f4945]">You haven&apos;t registered any vehicles yet. Click below to add your first bus to the fleet and start accepting bookings.</p>
                <Link href="/operator/fleet" className="bg-[#00342b] text-white px-8 py-3 rounded-xl font-bold hover:bg-[#004d40] hover:shadow-lg transition-all duration-300">
                  Manage Fleet
                </Link>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {vehicles.map(v => {
                  const vehicleImages = getVehicleImages(v)
                  return (
                  <div key={v.id} className="glass-card electric-glow p-5 rounded-xl border border-white/40 flex flex-col gap-4 group hover:-translate-y-1 transition-transform duration-300">
                    <OperatorVehicleImageSlider
                      name={v.name}
                      registrationNumber={v.registration_number}
                      seats={v.capacity_seats}
                      features={v.features}
                      images={vehicleImages}
                      heightClassName="h-32"
                      sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 25vw"
                    />
                    <div className="space-y-1">
                      <h3 className="text-lg font-bold text-[#00342b]">{v.name}</h3>
                      <div className="flex items-center gap-2 text-[#3f4945]">
                        <span className="material-symbols-outlined text-[18px]">license</span>
                        <span className="text-sm font-mono font-medium">{v.registration_number}</span>
                      </div>
                    </div>
                    <div className="flex justify-between items-center pt-3 border-t border-[#bfc9c4]/30">
                      <div className="flex items-center gap-1.5 text-[#006493]">
                        <span className="material-symbols-outlined text-[18px]">airline_seat_recline_extra</span>
                        <span className="text-sm font-semibold">{v.capacity_seats} Seats</span>
                      </div>
                      <span className="flex items-center gap-1 text-green-600 text-xs font-bold">
                        <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse"></span> Active
                      </span>
                    </div>
                  </div>
                  )
                })}
              </div>
            )}
          </section>

          {/* Recent Bookings Section */}
          {(() => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const normalizedBookings: OperatorBookingRow[] = bookings.map((b: any) => {
              const cust = b.users
              const isWholeVehicle = b.booking_type === 'whole_vehicle'
              const sched = b.schedules
              const originName = sched?.routes?.origin?.name || 'Unknown'
              const destName = sched?.routes?.destination?.name || 'Unknown'

              let formattedTime = 'Unknown'
              if (sched?.departure_time) {
                const dt = new Date(sched.departure_time)
                if (!isNaN(dt.getTime())) {
                  formattedTime = dt.toLocaleTimeString('en-IN', {
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: true,
                    timeZone: 'Asia/Kolkata',
                  })
                } else {
                  formattedTime = sched.departure_time.substring(0, 5)
                }
              }

              const customerName = cust?.name || 'Guest'
              const travelDate = b.travel_date || ''
              const displayDate = travelDate
                ? new Date(travelDate).toLocaleDateString('en-IN', {
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric',
                    timeZone: 'Asia/Kolkata',
                  })
                : '—'

              return {
                id: b.id,
                bookingReference: b.booking_reference || '',
                isWholeVehicle,
                status: b.status || 'pending',
                travelDate,
                displayDate,
                occasion: isWholeVehicle ? b.occasion || '' : '',
                customerName,
                customerInitials: customerName.substring(0, 2).toUpperCase(),
                callbackPhone: b.contact_phone || cust?.phone_number || null,
                accountPhone: cust?.phone_number || null,
                vehicleId: !isWholeVehicle ? sched?.vehicles?.id || null : null,
                vehicleName: !isWholeVehicle ? sched?.vehicles?.name || 'Unknown Bus' : '',
                vehicleRegNo: !isWholeVehicle ? sched?.vehicles?.registration_number || '' : '',
                departureTimeLabel: !isWholeVehicle ? formattedTime : '',
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                vehicleNames: (b.booking_vehicles || []).map((bv: any) => bv.vehicles?.name).filter(Boolean).join(', '),
                routeLabel: `${originName} → ${destName}`,
                routeSubLabel: `${sched?.vehicles?.name || ''}${sched?.vehicles?.name ? ' • ' : ''}${formattedTime}`,
                seatsRequested: b.seats_requested ?? null,
                seatNumbers: b.seat_numbers ?? null,
                isPastDate: Boolean(travelDate && travelDate < todayIstStr),
              }
            })

            return (
              <OperatorBookingsSection
                bookings={normalizedBookings}
                operatorName={profile?.name || 'Operator'}
                todayIstStr={todayIstStr}
              />
            )
          })()}
        </main>
      </div>
    </div>
  )
}
