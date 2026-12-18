export interface RealtimeSortableSchedule {
  departure_time: string
  status?: string | null
}

/**
 * Sorts bus schedules relative to current real time (`nowMs`):
 * 1. Currently active (`in_transit`, `boarding`) runs first (by departure_time asc)
 * 2. Upcoming runs (`departure_time >= nowMs`) serially ascending — bus starting soonest is first
 * 3. Paused or earlier-today runs whose scheduled departure_time already passed (`< nowMs`)
 */
export function sortSchedulesByRealtime<T extends RealtimeSortableSchedule>(
  schedules: T[],
  nowMs: number
): T[] {
  const getTier = (item: T): number => {
    const status = item.status || 'scheduled'
    if (status === 'in_transit') return 0
    if (status === 'boarding') return 1

    const depMs = new Date(item.departure_time).getTime()
    const isUpcoming = !isNaN(depMs) && depMs >= nowMs

    if (status === 'paused') {
      return isUpcoming ? 3 : 4
    }
    return isUpcoming ? 2 : 5
  }

  return [...schedules].sort((a, b) => {
    const tierA = getTier(a)
    const tierB = getTier(b)
    if (tierA !== tierB) {
      return tierA - tierB
    }

    const depA = new Date(a.departure_time).getTime()
    const depB = new Date(b.departure_time).getTime()
    if (isNaN(depA) && isNaN(depB)) return 0
    if (isNaN(depA)) return 1
    if (isNaN(depB)) return -1
    return depA - depB
  })
}
