'use client'

import { useState, useEffect, useRef, useMemo } from 'react'
import { createClient } from '@/utils/supabase/client'

export interface LiveLocationData {
  latitude: number
  longitude: number
  speed: number | null
  heading: number | null
  accuracy: number | null
  recorded_at: string
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const LIVE_STALE_SECONDS = 90
const POLL_INTERVAL_MS = 5000

export function useLiveBusTracking(scheduleId: string) {
  const isValidUuid = Boolean(scheduleId && UUID_REGEX.test(scheduleId))
  const [currentLocation, setCurrentLocation] = useState<LiveLocationData | null>(null)
  const [historyCoordinates, setHistoryCoordinates] = useState<Array<[number, number]>>([])
  const [isLive, setIsLive] = useState<boolean>(false)
  const [secondsSinceLastPing, setSecondsSinceLastPing] = useState<number>(-1)
  const [tripStatus, setTripStatus] = useState<string>('scheduled')
  const [pauseReason, setPauseReason] = useState<string | null>(null)
  const [loading, setLoading] = useState<boolean>(isValidUuid)

  const supabase = useMemo(() => createClient(), [])
  const lastPingTimeRef = useRef<number>(0)
  const lastRecordedAtRef = useRef<string | null>(null)
  const tripStatusRef = useRef<string>('scheduled')

  useEffect(() => {
    if (!isValidUuid) return
    let isMounted = true

    const applyLatestPoint = (pt: LiveLocationData, appendToTrail: boolean) => {
      if (!isMounted) return
      if (lastRecordedAtRef.current === pt.recorded_at) return

      lastRecordedAtRef.current = pt.recorded_at
      setCurrentLocation(pt)

      if (appendToTrail) {
        setHistoryCoordinates((prev) => {
          const last = prev[prev.length - 1]
          if (last && last[0] === pt.latitude && last[1] === pt.longitude) {
            return prev
          }
          return [...prev, [pt.latitude, pt.longitude]]
        })
      }

      const pingMs = new Date(pt.recorded_at).getTime()
      lastPingTimeRef.current = isNaN(pingMs) ? Date.now() : pingMs
      const diff = Math.max(0, Math.round((Date.now() - lastPingTimeRef.current) / 1000))
      setSecondsSinceLastPing(diff)
      setIsLive(diff <= LIVE_STALE_SECONDS)
    }

    const fetchInitialData = async () => {
      try {
        const [{ data: scheduleData }, { data: recentLocations }] = await Promise.all([
          supabase
            .from('schedules')
            .select('status, pause_reason')
            .eq('id', scheduleId)
            .single(),
          supabase
            .from('trip_locations')
            .select('latitude, longitude, speed, heading, accuracy, recorded_at')
            .eq('schedule_id', scheduleId)
            .order('recorded_at', { ascending: false })
            .limit(50),
        ])

        if (scheduleData && isMounted) {
          tripStatusRef.current = scheduleData.status
          setTripStatus(scheduleData.status)
          if (scheduleData.pause_reason !== undefined) {
            setPauseReason(scheduleData.pause_reason)
          }
        }

        if (recentLocations && recentLocations.length > 0 && isMounted) {
          const chronological = [...recentLocations].reverse()
          const trail: Array<[number, number]> = chronological.map((pt) => [
            pt.latitude,
            pt.longitude,
          ])
          setHistoryCoordinates(trail)
          applyLatestPoint(chronological[chronological.length - 1], false)
        }
      } catch (err) {
        console.error('Failed to fetch initial tracking data:', err)
      } finally {
        if (isMounted) {
          setLoading(false)
        }
      }
    }

    const pollLatestUpdate = async () => {
      if (!isMounted || document.visibilityState !== 'visible') return
      if (tripStatusRef.current === 'completed' || tripStatusRef.current === 'cancelled') return

      try {
        const [{ data: sched }, { data: latestRows }] = await Promise.all([
          supabase
            .from('schedules')
            .select('status, pause_reason')
            .eq('id', scheduleId)
            .single(),
          supabase
            .from('trip_locations')
            .select('latitude, longitude, speed, heading, accuracy, recorded_at')
            .eq('schedule_id', scheduleId)
            .order('recorded_at', { ascending: false })
            .limit(1),
        ])

        if (!isMounted) return

        if (sched) {
          tripStatusRef.current = sched.status
          setTripStatus(sched.status)
          if (sched.pause_reason !== undefined) {
            setPauseReason(sched.pause_reason)
          }
        }

        if (latestRows && latestRows.length > 0) {
          const latest = latestRows[0]
          if (
            !lastRecordedAtRef.current ||
            new Date(latest.recorded_at).getTime() > new Date(lastRecordedAtRef.current).getTime()
          ) {
            applyLatestPoint(latest, true)
          }
        }
      } catch {
        // Ignore transient poll errors; next interval/realtime will recover
      }
    }

    fetchInitialData()

    // Realtime subscription to trip_locations and schedule updates
    const channel = supabase
      .channel(`live-bus-${scheduleId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'trip_locations',
          filter: `schedule_id=eq.${scheduleId}`,
        },
        (payload) => {
          if (!isMounted) return
          applyLatestPoint(payload.new as LiveLocationData, true)
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'schedules',
          filter: `id=eq.${scheduleId}`,
        },
        (payload) => {
          if (!isMounted) return
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const updated = payload.new as any
          if (updated?.status) {
            tripStatusRef.current = updated.status
            setTripStatus(updated.status)
          }
          if ('pause_reason' in (updated || {})) {
            setPauseReason(updated.pause_reason || null)
          }
        }
      )
      .subscribe()

    // Fallback poll ensures updates appear reliably even if WebSocket stalls or connects late
    const pollId = setInterval(pollLatestUpdate, POLL_INTERVAL_MS)

    // Heartbeat ticker tracking seconds since last ping
    const intervalId = setInterval(() => {
      if (!isMounted) return
      if (lastPingTimeRef.current === 0) {
        setSecondsSinceLastPing(-1)
        setIsLive(false)
        return
      }
      const diffSecs = Math.max(0, Math.round((Date.now() - lastPingTimeRef.current) / 1000))
      setSecondsSinceLastPing(diffSecs)
      setIsLive(diffSecs <= LIVE_STALE_SECONDS)
    }, 1000)

    return () => {
      isMounted = false
      clearInterval(pollId)
      clearInterval(intervalId)
      supabase.removeChannel(channel)
    }
  }, [isValidUuid, scheduleId, supabase])

  return {
    currentLocation,
    historyCoordinates,
    isLive,
    secondsSinceLastPing,
    tripStatus,
    pauseReason,
    loading,
  }
}
