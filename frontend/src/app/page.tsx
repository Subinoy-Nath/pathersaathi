import HomeClient from './HomeClient'
import { getTodaySchedules, getTodayIstRange, getReservedWholeVehicles, TodayScheduleItem } from './actions'
import { getCachedAuthSession } from '@/lib/authServer'
import {
  getCachedLocations,
  getCachedActiveVehicles,
  getCachedActiveBroadcasts,
  getCachedPlatformSettings,
} from '@/lib/cachedPublicData'

export default async function Home({
  searchParams,
}: {
  searchParams?: Promise<{ tab?: string }>
}) {
  const resolvedParams = searchParams ? await searchParams : undefined
  const initialTab = resolvedParams?.tab === 'track' ? 'track' : 'book'

  const [todayRange, locations, vehicles, broadcasts, { user }, platformSettings] = await Promise.all([
    getTodayIstRange(),
    getCachedLocations(),
    getCachedActiveVehicles(),
    getCachedActiveBroadcasts(),
    getCachedAuthSession(),
    getCachedPlatformSettings(),
  ])
  const { todayDateStr, nowMs } = todayRange

  const [initialReservedRes, todayRes] = await Promise.all([
    getReservedWholeVehicles(todayDateStr),
    user ? getTodaySchedules() : Promise.resolve(null),
  ])

  const initialReservedVehicleIds = initialReservedRes.success ? initialReservedRes.reservedVehicleIds : []
  const initialTodaySchedules: TodayScheduleItem[] =
    todayRes && todayRes.success && todayRes.schedules ? todayRes.schedules : []

  return (
    <HomeClient
      locations={locations}
      vehicles={vehicles}
      initialBroadcasts={broadcasts}
      initialUser={user ? { id: user.id, email: user.email } : null}
      initialTodaySchedules={initialTodaySchedules}
      initialReservedVehicleIds={initialReservedVehicleIds}
      initialTab={initialTab}
      initialPlatformSettings={platformSettings}
      initialTodayDate={todayDateStr}
      initialNowMs={nowMs}
    />
  )
}
