export interface StationTimeEntry {
  name: string
  stop_order?: number
  time?: string | null
}

export interface TimelineStop {
  name: string
  time: string | null
  isOrigin?: boolean
  isDestination?: boolean
}

export type TimelineSegment<T extends TimelineStop = TimelineStop> =
  | { kind: 'stop'; key: string; stop: T; index: number }
  | { kind: 'hidden_group'; key: string; stops: T[] }

/**
 * Returns true when a stop has a real scheduled time (not blank or placeholder).
 */
export function hasStopTime(time: string | null | undefined): boolean {
  if (typeof time !== 'string') return false
  const trimmed = time.trim()
  if (!trimmed) return false
  if (trimmed === '--:--' || trimmed === '--' || trimmed === '—' || trimmed === '-') return false
  return true
}

/**
 * Validates strict 24-hour HH:MM time strings (allows single-digit hour like "8:05").
 */
export function isValidHHMM(time: string | null | undefined): boolean {
  if (typeof time !== 'string') return false
  const trimmed = time.trim()
  if (!/^\d{1,2}:\d{2}$/.test(trimmed)) return false
  const [h, m] = trimmed.split(':').map(Number)
  return h >= 0 && h <= 23 && m >= 0 && m <= 59
}

/**
 * Groups an ordered list of stops so main timed stops (origin, timed intermediate stops,
 * destination) stay visible while consecutive untimed intermediate stops are collapsed
 * into clickable "in between" groups between the timed stops.
 */
export function groupStopsIntoTimedSegments<T extends TimelineStop>(
  stops: T[]
): TimelineSegment<T>[] {
  const segments: TimelineSegment<T>[] = []
  let pendingUntimed: T[] = []

  const flushUntimed = (beforeIndex: number) => {
    if (pendingUntimed.length === 0) return
    segments.push({
      kind: 'hidden_group',
      key: `hidden-before-${beforeIndex}`,
      stops: pendingUntimed,
    })
    pendingUntimed = []
  }

  stops.forEach((stop, index) => {
    const isEndpoint =
      index === 0 ||
      index === stops.length - 1 ||
      Boolean(stop.isOrigin) ||
      Boolean(stop.isDestination)

    if (isEndpoint || hasStopTime(stop.time)) {
      flushUntimed(index)
      segments.push({
        kind: 'stop',
        key: `stop-${index}`,
        stop,
        index,
      })
    } else {
      pendingUntimed.push(stop)
    }
  })

  flushUntimed(stops.length)
  return segments
}

/**
 * Resolves a stop's scheduled time from schedules.station_times using exact
 * case-insensitive match first, then substring fallback.
 */
export function resolveStationTime(
  stationTimes: StationTimeEntry[] | null | undefined,
  locationName: string | null | undefined
): string | null {
  if (!Array.isArray(stationTimes) || stationTimes.length === 0 || !locationName) {
    return null
  }
  const key = locationName.toLowerCase().trim()
  if (!key) return null

  for (const entry of stationTimes) {
    if (!entry?.name) continue
    if (entry.name.toLowerCase().trim() === key) {
      return hasStopTime(entry.time) ? entry.time!.trim() : null
    }
  }

  for (const entry of stationTimes) {
    if (!entry?.name) continue
    const entryKey = entry.name.toLowerCase().trim()
    if (!entryKey) continue
    if (key.includes(entryKey) || entryKey.includes(key)) {
      return hasStopTime(entry.time) ? entry.time!.trim() : null
    }
  }

  return null
}

export interface RouteEndpointInfo {
  origin_id: string | null
  destination_id: string | null
  origin?: { name?: string | null } | null
  destination?: { name?: string | null } | null
  route_stops?: Array<{
    location_id: string | null
    custom_name?: string | null
    location?: { name?: string | null } | null
  }> | null
}

/**
 * Determines whether seat booking is allowed for a (pickupId, destinationId) pair
 * on a given schedule. Origin and destination are always allowed (main stations);
 * intermediate stops are allowed ONLY if they have a scheduled time in station_times.
 */
export function evaluateRouteBookingEligibility(
  route: RouteEndpointInfo | null | undefined,
  stationTimes: StationTimeEntry[] | null | undefined,
  pickupId: string,
  destinationId: string
): {
  bookable: boolean
  untimedStops: string[]
  message?: string
} {
  if (!route) {
    return { bookable: true, untimedStops: [] }
  }

  const untimedStops: string[] = []

  const checkLocation = (locationId: string) => {
    // Main route origin and destination always have schedule departure/arrival times
    if (locationId === route.origin_id || locationId === route.destination_id) {
      return
    }
    const matchingStop = (route.route_stops || []).find(
      (s) => s.location_id === locationId
    )
    const stopName =
      matchingStop?.location?.name || matchingStop?.custom_name || 'Selected stop'

    const time = resolveStationTime(stationTimes, stopName)
    if (!hasStopTime(time)) {
      if (!untimedStops.includes(stopName)) {
        untimedStops.push(stopName)
      }
    }
  }

  checkLocation(pickupId)
  checkLocation(destinationId)

  if (untimedStops.length > 0) {
    const namesLabel = untimedStops.join(' and ')
    return {
      bookable: false,
      untimedStops,
      message: `Seat booking is available only for main timed stations. ${namesLabel} ${untimedStops.length === 1 ? 'does' : 'do'} not have a scheduled time.`,
    }
  }

  return { bookable: true, untimedStops: [] }
}
