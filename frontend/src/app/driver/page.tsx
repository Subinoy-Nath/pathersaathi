'use client'

import React, { useEffect, useState, useMemo, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/utils/supabase/client'
import {
  useDriverLocation,
  getPersistedDriverTracking,
  clearPersistedDriverTracking,
} from '@/hooks/useDriverLocation'
import { useScreenWakeLock } from '@/hooks/useScreenWakeLock'
import { revalidateTrackingSchedules } from '@/app/actions'
import { playTripStartCue } from '@/utils/audio'
import { getSafeErrorMessage, sanitizeUserFacingMessage } from '@/lib/errorMessages'
import { isValidUuid, sanitizeFilterUuids } from '@/lib/inputValidation'
import {
  Bus,
  MapPin,
  Clock,
  Users,
  CheckCircle2,
  AlertTriangle,
  Play,
  RotateCw,
  LogOut,
  Navigation,
  Wifi,
  WifiOff,
  Radio,
  Crosshair,
  Loader2,
  PauseCircle
} from 'lucide-react'

interface AllottedVehicle {
  id: string
  name: string
  registration_number: string | null
  capacity_seats: number
}

interface ScheduleTrip {
  id: string
  status: string
  departure_time: string
  arrival_time: string
  total_seats: number
  available_seats: number
  vehicle_id: string
  driver_id: string | null
  vehicle?: {
    id: string
    name: string
    registration_number: string | null
    capacity_seats: number
    assigned_driver_id: string | null
  } | null
  route?: {
    id: string
    originName: string
    destName: string
  } | null
  bookedPassengers: number
}

const emptySubscribe = () => () => {}
const getWakeLockSnapshot = () =>
  typeof navigator !== 'undefined' && 'wakeLock' in navigator
const getWakeLockServerSnapshot = () => false

const subscribeOnlineStatus = (callback: () => void) => {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener('online', callback)
  window.addEventListener('offline', callback)
  return () => {
    window.removeEventListener('online', callback)
    window.removeEventListener('offline', callback)
  }
}
const getOnlineSnapshot = () =>
  typeof navigator !== 'undefined' ? navigator.onLine : true
const getOnlineServerSnapshot = () => true

export default function DriverCockpitPage() {
  const router = useRouter()
  const supabase = useMemo(() => createClient(), [])

  const [driverId, setDriverId] = useState<string>('')
  const [driverName, setDriverName] = useState<string>('Driver')
  const [userRole, setUserRole] = useState<string>('')
  const [allottedVehicles, setAllottedVehicles] = useState<AllottedVehicle[]>([])
  const [trips, setTrips] = useState<ScheduleTrip[]>([])
  const [selectedTripId, setSelectedTripId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [starting, setStarting] = useState(false)
  const [togglingShare, setTogglingShare] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const [gpsReady, setGpsReady] = useState(false)
  const wakeLockReady = useSyncExternalStore(
    emptySubscribe,
    getWakeLockSnapshot,
    getWakeLockServerSnapshot
  )
  const isOnline = useSyncExternalStore(
    subscribeOnlineStatus,
    getOnlineSnapshot,
    getOnlineServerSnapshot
  )
  const [error, setError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  const activeTrip = trips.find((t) => t.id === selectedTripId) || trips[0] || null
  const wakeLock = useScreenWakeLock()

  // Direct cockpit GPS sharing hook for the active/selected allotted run
  const cockpitLocation = useDriverLocation({
    scheduleId: activeTrip?.id || '',
    vehicleId: activeTrip?.vehicle_id || '',
    driverId,
  })

  // Auto-resume background GPS sharing if this allotted trip was actively sharing before tab reload
  const autoResumedRef = React.useRef<string | null>(null)
  useEffect(() => {
    if (!activeTrip || !driverId) return
    if (activeTrip.status !== 'in_transit') return
    if (cockpitLocation.isTracking) return
    if (autoResumedRef.current === activeTrip.id) return

    const persisted = getPersistedDriverTracking()
    if (persisted && persisted.scheduleId === activeTrip.id && persisted.driverId === driverId) {
      autoResumedRef.current = activeTrip.id
      cockpitLocation.startTracking()
      void wakeLock.requestLock()
    }
  }, [activeTrip, cockpitLocation, driverId, wakeLock])

  // Hardware capability check
  useEffect(() => {
    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        () => setGpsReady(true),
        () => setGpsReady(false),
        { timeout: 5000 }
      )
    }
  }, [])

  // Fetch driver allotted vehicles & schedules
  useEffect(() => {
    let isMounted = true

    async function fetchAllottedData() {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser()
        if (!user) {
          router.push('/driver/login')
          return
        }

        if (isMounted) setDriverId(user.id)

        const { data: profile } = await supabase
          .from('users')
          .select('name, role')
          .eq('id', user.id)
          .single()

        if (isMounted) {
          if (profile?.name) setDriverName(profile.name)
          if (profile?.role) setUserRole(profile.role)
        }

        // 1. Fetch buses directly allotted to this driver
        const { data: vehiclesData, error: vehiclesError } = await supabase
          .from('vehicles')
          .select('id, name, registration_number, capacity_seats')
          .eq('assigned_driver_id', user.id)
          .is('deleted_at', null)
          .order('name', { ascending: true })

        if (vehiclesError) throw vehiclesError

        const myVehicles = vehiclesData || []
        const myVehicleIds = myVehicles.map((v) => v.id)
        if (isMounted) setAllottedVehicles(myVehicles)

        const isDriverRole = profile?.role === 'driver'
        const safeVehicleIds = sanitizeFilterUuids(myVehicleIds)

        // Drivers only see schedules belonging to the bus(es) currently allotted to them
        if (isDriverRole && safeVehicleIds.length === 0) {
          if (isMounted) {
            setTrips([])
            setSelectedTripId(null)
            setError(null)
          }
          return
        }

        // 2. Fetch active schedules strictly for the driver's allotted bus(es)
        let schedQuery = supabase
          .from('schedules')
          .select(
            `
            id,
            status,
            departure_time,
            arrival_time,
            total_seats,
            available_seats,
            vehicle_id,
            driver_id,
            vehicles (
              id,
              name,
              registration_number,
              capacity_seats,
              assigned_driver_id
            ),
            routes (
              id,
              origin:locations!routes_origin_id_fkey(name),
              destination:locations!routes_destination_id_fkey(name)
            )
          `
          )
          .in('status', ['scheduled', 'boarding', 'in_transit'])
          .is('deleted_at', null)
          .order('departure_time', { ascending: true })
          .limit(15)

        if (isDriverRole) {
          schedQuery = schedQuery.in('vehicle_id', safeVehicleIds)
        } else if (safeVehicleIds.length > 0 && isValidUuid(user.id)) {
          const vehicleFilter = safeVehicleIds.map((id) => `"${id}"`).join(',')
          schedQuery = schedQuery.or(`driver_id.eq."${user.id}",vehicle_id.in.(${vehicleFilter})`)
        }

        const { data: schedulesData, error: schedError } = await schedQuery
        if (schedError) throw schedError

        // 3. Fetch booked passenger counts
        const formattedTrips: ScheduleTrip[] = await Promise.all(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (schedulesData || []).map(async (s: any) => {
            const { count } = await supabase
              .from('bookings')
              .select('*', { count: 'exact', head: true })
              .eq('schedule_id', s.id)
              .eq('status', 'approved')

            return {
              id: s.id,
              status: s.status,
              departure_time: s.departure_time,
              arrival_time: s.arrival_time,
              total_seats: s.total_seats,
              available_seats: s.available_seats,
              vehicle_id: s.vehicle_id,
              driver_id: s.driver_id,
              vehicle: s.vehicles,
              route: s.routes
                ? {
                    id: s.routes.id,
                    originName: s.routes.origin?.name || 'Unknown',
                    destName: s.routes.destination?.name || 'Unknown',
                  }
                : null,
              bookedPassengers: count || 0,
            }
          })
        )

        // Prioritize in_transit first, then today's/nearest departures
        formattedTrips.sort((a, b) => {
          if (a.status === 'in_transit' && b.status !== 'in_transit') return -1
          if (b.status === 'in_transit' && a.status !== 'in_transit') return 1
          return new Date(a.departure_time).getTime() - new Date(b.departure_time).getTime()
        })

        if (isMounted) {
          setTrips(formattedTrips)
          setError(null)
          if (formattedTrips.length > 0) {
            setSelectedTripId((prev) =>
              prev && formattedTrips.some((t) => t.id === prev) ? prev : formattedTrips[0].id
            )
          } else {
            setSelectedTripId(null)
          }
        }
      } catch (err: unknown) {
        if (isMounted) {
          setError(
            getSafeErrorMessage(
              err,
              'ট্রিপ তালিকা লোড করতে ব্যর্থ / Failed to load allotted trips',
              'driverCockpit:loadTrips'
            )
          )
        }
      } finally {
        if (isMounted) {
          setLoading(false)
        }
      }
    }

    fetchAllottedData()

    return () => {
      isMounted = false
    }
  }, [supabase, router, refreshKey])

  const handleRefresh = () => {
    setLoading(true)
    setRefreshKey((prev) => prev + 1)
  }

  // Ensure schedule is marked in_transit via RPC before sharing live GPS
  const ensureTripInTransit = async (trip: ScheduleTrip) => {
    if (trip.status === 'in_transit') return true

    const { data, error: rpcError } = await supabase.rpc('driver_start_trip', {
      p_schedule_id: trip.id,
    })

    if (rpcError) {
      throw new Error(
        getSafeErrorMessage(
          rpcError,
          'ট্রিপ শুরু করা যায়নি / Could not start trip. Please try again.',
          'driverCockpit:startTrip'
        )
      )
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = data as any
    if (result && result.success === false) {
      throw new Error(
        sanitizeUserFacingMessage(
          result.error,
          'ট্রিপ শুরু করার অনুমতি নেই / Authorization failed'
        )
      )
    }

    setTrips((prev) =>
      prev.map((t) => (t.id === trip.id ? { ...t, status: 'in_transit' } : t))
    )
    revalidateTrackingSchedules().catch(() => {})
    return true
  }

  // Start or resume full-screen Trip HUD
  const handleStartTrip = async (scheduleId: string) => {
    const trip = trips.find((t) => t.id === scheduleId)
    if (!trip) return

    setStarting(true)
    setError(null)

    try {
      await ensureTripInTransit(trip)
      cockpitLocation.stopTracking(false)
      playTripStartCue()
      router.push(`/driver/trip/${scheduleId}`)
    } catch (err: unknown) {
      console.error('Error starting trip:', err)
      setError(
        err instanceof Error
          ? sanitizeUserFacingMessage(err.message, 'ব্যর্থ হয়েছে / Operation failed')
          : 'ব্যর্থ হয়েছে / Operation failed'
      )
      setStarting(false)
    }
  }

  // Toggle direct phone GPS sharing right from the cockpit
  const handleToggleCockpitGps = async () => {
    if (!activeTrip) return

    if (cockpitLocation.isTracking) {
      cockpitLocation.stopTracking(true)
      await wakeLock.releaseLock()
      return
    }

    setTogglingShare(true)
    setError(null)
    try {
      await ensureTripInTransit(activeTrip)
      cockpitLocation.startTracking()
      await wakeLock.requestLock()
      playTripStartCue()
      setGpsReady(true)
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? sanitizeUserFacingMessage(err.message, 'Could not start GPS sharing')
          : 'Could not start GPS sharing'
      )
    } finally {
      setTogglingShare(false)
    }
  }

  const handleLogout = async () => {
    setLoggingOut(true)
    cockpitLocation.stopTracking(true)
    clearPersistedDriverTracking()
    await wakeLock.releaseLock()
    await supabase.auth.signOut()
    router.push('/driver/login')
  }

  return (
    <div className="min-h-screen bg-[#001712] text-white flex flex-col p-4 sm:p-6 max-w-xl mx-auto w-full">
      {/* Top Header Bar */}
      <div className="flex items-center justify-between pb-4 border-b border-[#004d40]/40">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#00E676]/15 border border-[#00E676]/40 flex items-center justify-center text-[#00E676]">
            <Bus className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xs text-white/60 uppercase tracking-wider font-semibold">
              চালক ককপিট / Driver Cockpit
            </div>
            <div className="text-base font-bold text-white flex items-center gap-2">
              <span>{driverName}</span>
              <span className="text-[10px] bg-[#00E676]/20 text-[#00E676] px-2 py-0.5 rounded-full font-mono">
                CABIN
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleRefresh}
            className="p-2 rounded-xl bg-[#002B22] border border-[#004D40] text-[#00E676] hover:bg-[#00382d] active:scale-95"
            title="Refresh"
          >
            <RotateCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={handleLogout}
            disabled={loggingOut}
            className="p-2 rounded-xl bg-[#002B22] border border-[#004D40] text-red-400 hover:bg-red-950/40 active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed"
            title="Logout"
          >
            {loggingOut ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <LogOut className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>

      {/* Connectivity & Hardware Status Ticker */}
      <div className="grid grid-cols-3 gap-2 my-4">
        <div className="bg-[#002B22] border border-[#004D40]/50 rounded-xl p-2.5 flex items-center gap-2">
          {isOnline ? (
            <Wifi className="w-4 h-4 text-[#00E676]" />
          ) : (
            <WifiOff className="w-4 h-4 text-[#FFB300]" />
          )}
          <span className="text-[11px] font-bold">{isOnline ? '4G Online' : 'Offline'}</span>
        </div>

        <div className="bg-[#002B22] border border-[#004D40]/50 rounded-xl p-2.5 flex items-center gap-2">
          <Navigation
            className={`w-4 h-4 ${
              cockpitLocation.isTracking || gpsReady ? 'text-[#00E676]' : 'text-[#FFB300]'
            }`}
          />
          <span className="text-[11px] font-bold">
            {cockpitLocation.isTracking ? 'Sharing GPS' : gpsReady ? 'GPS Ready' : 'Tap to Allow'}
          </span>
        </div>

        <div className="bg-[#002B22] border border-[#004D40]/50 rounded-xl p-2.5 flex items-center gap-2">
          <Radio className={`w-4 h-4 ${wakeLockReady ? 'text-[#00E676]' : 'text-white/40'}`} />
          <span className="text-[11px] font-bold">
            {wakeLockReady ? 'Wake Lock' : 'Normal Lock'}
          </span>
        </div>
      </div>

      {/* Role Warning if signed in user is not driver/operator/server */}
      {userRole && !['driver', 'operator', 'server'].includes(userRole) && (
        <div className="mb-4 bg-amber-950/70 border border-amber-500/50 rounded-2xl p-4 flex items-start gap-3 text-amber-100 text-xs">
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">Driver role required for GPS transmission</p>
            <p className="text-amber-200/80 mt-0.5">
              Your account role is currently &ldquo;{userRole}&rdquo;. Ask your operator to assign
              you as a driver and allot a bus to your account.
            </p>
          </div>
        </div>
      )}

      {/* Allotted Bus Summary Pill(s) */}
      {allottedVehicles.length > 0 && (
        <div className="mb-4 bg-[#002B22]/90 border border-[#00E676]/30 rounded-2xl p-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#00E676]/15 flex items-center justify-center text-[#00E676] shrink-0">
              <Bus className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-[10px] font-bold text-[#00E676] uppercase tracking-wider">
                বরাদ্দকৃত গাড়ি / Allotted Bus
              </div>
              <div className="text-sm font-extrabold text-white truncate">
                {allottedVehicles.map((v) => `${v.name} (${v.registration_number || 'Bus'})`).join(', ')}
              </div>
            </div>
          </div>
          <span className="text-[11px] font-mono bg-[#00E676]/15 text-[#00E676] px-2.5 py-1 rounded-full shrink-0">
            {allottedVehicles[0].capacity_seats} Seats
          </span>
        </div>
      )}

      {/* Error Notice */}
      {(error || cockpitLocation.error) && (
        <div className="mb-4 bg-red-950/70 border border-red-500/50 rounded-2xl p-4 flex items-start gap-3 text-red-200 text-xs sm:text-sm">
          <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
          <p className="font-bold">{error || cockpitLocation.error}</p>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col justify-between">
        {loading ? (
          <div className="flex-1 flex flex-col items-center justify-center p-12 text-center text-white/60">
            <div className="w-10 h-10 border-3 border-[#00E676]/30 border-t-[#00E676] rounded-full animate-spin mb-3" />
            <p className="text-sm font-bold text-[#00E676]">আজকের ট্রিপ লোড হচ্ছে...</p>
            <p className="text-xs text-white/40 mt-1">Fetching your allotted bus schedules...</p>
          </div>
        ) : trips.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-[#002B22]/60 rounded-3xl border border-[#004D40] my-4">
            <Bus className="w-16 h-16 text-white/30 mb-4" />
            <h3 className="text-lg font-bold text-white mb-1">
              {allottedVehicles.length > 0
                ? 'আপনার বরাদ্দকৃত বাসের কোনো সক্রিয় ট্রিপ নেই'
                : 'আজকের কোনো ট্রিপ নির্ধারিত নেই'}
            </h3>
            <p className="text-xs text-white/60 max-w-xs mb-6">
              {allottedVehicles.length > 0
                ? 'Your bus is allotted, but no scheduled departure runs are active right now. Ask your operator to add or enable a schedule.'
                : 'No allotted bus or active schedule found for your account. Please ask your fleet operator to allot your bus.'}
            </p>
            <button
              type="button"
              onClick={handleRefresh}
              className="px-6 py-3 bg-[#00E676]/15 border border-[#00E676]/40 text-[#00E676] rounded-xl text-sm font-bold flex items-center gap-2"
            >
              <RotateCw className="w-4 h-4" /> রিফ্রেশ করুন / Refresh
            </button>
          </div>
        ) : (
          <div className="space-y-4 my-2">
            {/* Run Selection if multiple */}
            {trips.length > 1 && (
              <div>
                <label className="text-xs font-bold text-[#00E676] uppercase tracking-wider block mb-2">
                  নির্ধারিত ট্রিপ নির্বাচন করুন / Select Allotted Run:
                </label>
                <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-none">
                  {trips.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        if (cockpitLocation.isTracking) cockpitLocation.stopTracking()
                        setSelectedTripId(t.id)
                      }}
                      className={`px-3 py-2 rounded-xl text-xs font-bold whitespace-nowrap border transition-all ${
                        t.id === activeTrip?.id
                          ? 'bg-[#00E676] text-black border-[#00E676]'
                          : 'bg-[#002B22] text-white/80 border-[#004D40] hover:border-[#00E676]/50'
                      }`}
                    >
                      {t.status === 'in_transit' && '● '}
                      {t.route ? `${t.route.originName} → ${t.route.destName}` : t.id.slice(0, 8)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Active Run Card */}
            {activeTrip && (
              <div className="bg-[#002B22] border-2 border-[#00E676]/40 rounded-3xl p-5 shadow-[0_10px_30px_rgba(0,0,0,0.5)] relative overflow-hidden">
                <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-[#00E676] to-[#00affe]" />

                {/* Status Badge */}
                <div className="flex items-center justify-between mb-4">
                  <span className="text-xs font-bold text-[#00E676] uppercase tracking-wider">
                    বরাদ্দকৃত ট্রিপ / ALLOTTED RUN
                  </span>
                  <span
                    className={`px-2.5 py-1 rounded-full text-xs font-extrabold uppercase tracking-wide flex items-center gap-1.5 ${
                      activeTrip.status === 'in_transit'
                        ? 'bg-[#00E676] text-black animate-pulse'
                        : 'bg-white/10 text-white border border-white/20'
                    }`}
                  >
                    {activeTrip.status === 'in_transit' ? (
                      <>
                        <span className="w-2 h-2 rounded-full bg-black" />
                        চলমান / IN TRANSIT
                      </>
                    ) : (
                      'নির্ধারিত / SCHEDULED'
                    )}
                  </span>
                </div>

                {/* Route Header */}
                <div className="mb-4">
                  <div className="text-xs text-white/50 mb-1 flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-[#00E676]" /> রুট / ROUTE:
                  </div>
                  <div className="text-xl sm:text-2xl font-extrabold text-white flex items-center gap-2 flex-wrap">
                    <span>{activeTrip.route?.originName || 'Origin'}</span>
                    <span className="text-[#00E676]">───➔</span>
                    <span>{activeTrip.route?.destName || 'Destination'}</span>
                  </div>
                </div>

                {/* Vehicle & Time Grid */}
                <div className="grid grid-cols-2 gap-3 py-3 border-t border-b border-[#004D40]/60 my-3">
                  <div>
                    <div className="text-[11px] text-white/50 mb-0.5">গাড়ি / BUS:</div>
                    <div className="font-bold text-white text-base">
                      {activeTrip.vehicle?.name || 'Bus'}
                    </div>
                    <div className="font-mono text-xs text-[#00E676]">
                      {activeTrip.vehicle?.registration_number || 'Reg N/A'}
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] text-white/50 mb-0.5 flex items-center gap-1">
                      <Clock className="w-3 h-3 text-[#00E676]" /> ছাড়ার সময় / DEPARTURE:
                    </div>
                    <div className="font-bold text-white text-base">
                      {new Date(activeTrip.departure_time).toLocaleTimeString('en-IN', {
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: true,
                        timeZone: 'Asia/Kolkata',
                      })}
                    </div>
                    <div className="text-xs text-white/50">
                      {new Date(activeTrip.departure_time).toLocaleDateString('en-IN', {
                        day: 'numeric',
                        month: 'short',
                        timeZone: 'Asia/Kolkata',
                      })}
                    </div>
                  </div>
                </div>

                {/* Passengers count */}
                <div className="flex items-center justify-between text-xs text-white/80 py-1">
                  <span className="flex items-center gap-1.5 font-semibold">
                    <Users className="w-4 h-4 text-[#00E676]" /> যাত্রী বুকিং / Booked:
                  </span>
                  <span className="font-mono font-bold text-base text-[#00E676]">
                    {activeTrip.bookedPassengers} জন
                  </span>
                </div>

                {/* Direct Phone GPS Live Sharing Panel */}
                <div className="mt-4 pt-3 border-t border-[#004D40]/60 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold">
                      <span
                        className={`w-2.5 h-2.5 rounded-full ${
                          cockpitLocation.isTracking ? 'bg-[#00E676] animate-ping' : 'bg-white/30'
                        }`}
                      />
                      <span>
                        {cockpitLocation.isTracking
                          ? 'ফোনের GPS লাইভ শেয়ার হচ্ছে / Sharing Live GPS'
                          : 'ফোনের GPS শেয়ারিং বন্ধ / Phone GPS Paused'}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={togglingShare}
                      onClick={handleToggleCockpitGps}
                      className={`px-3 py-1.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 transition ${
                        cockpitLocation.isTracking
                          ? 'bg-red-500/20 text-red-300 border border-red-400/40'
                          : 'bg-[#00E676]/20 text-[#00E676] border border-[#00E676]/50'
                      }`}
                    >
                      {cockpitLocation.isTracking ? (
                        <>
                          <PauseCircle className="w-3.5 h-3.5" /> Stop GPS
                        </>
                      ) : togglingShare ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Processing...
                        </>
                      ) : (
                        <>
                          <Crosshair className="w-3.5 h-3.5" /> Share Live GPS
                        </>
                      )}
                    </button>
                  </div>

                  {cockpitLocation.isTracking && (
                    <div className="bg-[#001712]/80 border border-[#004D40] rounded-xl p-3 flex items-center justify-between gap-2 text-[11px] font-mono">
                      <div className="space-y-0.5">
                        <div className="text-[#00E676] font-bold">
                          {cockpitLocation.latitude !== null && cockpitLocation.longitude !== null
                            ? `${cockpitLocation.latitude.toFixed(5)}, ${cockpitLocation.longitude.toFixed(5)}`
                            : 'Acquiring phone GPS coordinates...'}
                        </div>
                        <div className="text-white/60">
                          Speed: {cockpitLocation.speed ?? 0} km/h • ±
                          {cockpitLocation.accuracy ? Math.round(cockpitLocation.accuracy) : '--'}m •{' '}
                          {cockpitLocation.pingCount} pings synced
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={cockpitLocation.sendCurrentLocationNow}
                        className="px-2.5 py-1.5 rounded-lg bg-[#00E676] text-black font-bold shrink-0"
                      >
                        Ping Now
                      </button>
                    </div>
                  )}
                </div>

                {/* Checklist Summary */}
                <div className="mt-3 pt-3 border-t border-[#004D40]/60 space-y-1.5 text-xs text-white/70">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-[#00E676]" />
                    <span>অবস্থান সনাক্তকরণ প্রস্তুত (Phone GPS Watcher Ready)</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-[#00E676]" />
                    <span>স্ক্রিন লক নিয়ন্ত্রণ সক্ষম (Wake Lock Ready)</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Massive START / RESUME TRIP Button (80px height) */}
        {activeTrip && (
          <div className="pt-4 pb-2 space-y-3">
            <button
              type="button"
              disabled={starting}
              onClick={() => handleStartTrip(activeTrip.id)}
              className="w-full h-[80px] bg-[#00E676] hover:bg-[#00c864] active:scale-[0.98] text-black font-extrabold text-xl sm:text-2xl rounded-3xl flex items-center justify-center gap-3 shadow-[0_8px_30px_rgba(0,230,118,0.4)] transition-all cursor-pointer disabled:opacity-50"
            >
              {starting ? (
                <div className="flex items-center gap-3">
                  <div className="w-7 h-7 border-4 border-black border-t-transparent rounded-full animate-spin" />
                  <span>ট্রিপ শুরু হচ্ছে...</span>
                </div>
              ) : activeTrip.status === 'in_transit' ? (
                <>
                  <Navigation className="w-8 h-8 animate-pulse" />
                  <span>লাইভ HUD খুলুন / OPEN LIVE GPS HUD</span>
                </>
              ) : (
                <>
                  <Play className="w-8 h-8 fill-black" />
                  <span>যাত্রা ও GPS শুরু করুন / START TRIP</span>
                </>
              )}
            </button>

            <p className="text-center text-xs text-white/50 font-medium">
              ⚠️ গাড়ি চালানোর সময় ফোনে হাত দেবেন না • Keep phone mounted during transit
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
