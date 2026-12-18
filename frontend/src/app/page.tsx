import HomeClient from './HomeClient'
import { getTodaySchedules, getTodayIstRange, TodayScheduleItem } from './actions'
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

  const [{ todayDateStr, nowMs }, locations, vehicles, broadcasts, { user }, platformSettings] = await Promise.all([
    getTodayIstRange(),
    getCachedLocations(),
    getCachedActiveVehicles(),
    getCachedActiveBroadcasts(),
    getCachedAuthSession(),
    getCachedPlatformSettings(),
  ])

  let initialTodaySchedules: TodayScheduleItem[] = []
  if (user) {
    const todayRes = await getTodaySchedules()
    if (todayRes.success && todayRes.schedules) {
      initialTodaySchedules = todayRes.schedules
    }
  }

  return (
    <HomeClient
      locations={locations}
      vehicles={vehicles}
      initialBroadcasts={broadcasts}
      initialUser={user ? { id: user.id, email: user.email } : null}
      initialTodaySchedules={initialTodaySchedules}
      initialTab={initialTab}
      initialPlatformSettings={platformSettings}
      initialTodayDate={todayDateStr}
      initialNowMs={nowMs}
    />
  )
}
