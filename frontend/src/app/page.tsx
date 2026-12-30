import HomeClient from './HomeClient'
import { getTodaySchedules, getTodayIstRange, TodayScheduleItem } from './actions'
import { getCachedAuthSession } from '@/lib/authServer'
import {
  getCachedLocations,
  getCachedActiveVehicles,
  getCachedActiveBroadcasts,
  getCachedActiveFaqs,
  getCachedPlatformSettings,
  fetchUpcomingWholeVehicleReservations,
} from '@/lib/cachedPublicData'

export default async function Home({
  searchParams,
}: {
  searchParams?: Promise<{ tab?: string }>
}) {
  const resolvedParams = searchParams ? await searchParams : undefined
  const initialTab = resolvedParams?.tab === 'track' ? 'track' : 'book'

  const [todayRange, locations, vehicles, broadcasts, faqs, { user }, platformSettings] = await Promise.all([
    getTodayIstRange(),
    getCachedLocations(),
    getCachedActiveVehicles(),
    getCachedActiveBroadcasts(),
    getCachedActiveFaqs(),
    getCachedAuthSession(),
    getCachedPlatformSettings(),
  ])
  const { todayDateStr, nowMs } = todayRange

  const [initialReservationsByDate, todayRes] = await Promise.all([
    fetchUpcomingWholeVehicleReservations(todayDateStr),
    user ? getTodaySchedules() : Promise.resolve(null),
  ])

  const initialReservedVehicleIds = initialReservationsByDate[todayDateStr] || []
  const initialTodaySchedules: TodayScheduleItem[] =
    todayRes && todayRes.success && todayRes.schedules ? todayRes.schedules : []

  return (
    <HomeClient
      locations={locations}
      vehicles={vehicles}
      initialBroadcasts={broadcasts}
      initialFaqs={faqs}
      initialUser={user ? { id: user.id, email: user.email } : null}
      initialTodaySchedules={initialTodaySchedules}
      initialReservedVehicleIds={initialReservedVehicleIds}
      initialReservationsByDate={initialReservationsByDate}
      initialTab={initialTab}
      initialPlatformSettings={platformSettings}
      initialTodayDate={todayDateStr}
      initialNowMs={nowMs}
    />
  )
}
