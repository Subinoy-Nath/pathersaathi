'use client'

import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { createClient } from '@/utils/supabase/client'
import { offlineBuffer, BufferedLocation } from '@/utils/offlineGpsBuffer'
import { playGpsDisconnectCue, playGpsReconnectCue } from '@/utils/audio'

export interface DriverLocationState {
  isTracking: boolean
  latitude: number | null
  longitude: number | null
  speed: number | null // in km/h
  heading: number | null // in degrees (0-360)
  accuracy: number | null // in meters
  lastSyncedAt: Date | null
  pingCount: number
  error: string | null
  isOnline: boolean
  bufferedCount: number
}

export interface UseDriverLocationOptions {
  scheduleId: string
  vehicleId: string
  driverId: string
  minDistanceMeters?: number // default: 15m
  maxAccuracyThreshold?: number // default: 1000m
}

const ACTIVE_TRACKING_STORAGE_KEY = 'ps_active_driver_tracking_v1'
const HEARTBEAT_INTERVAL_MS = 15000

interface PersistedTrackingState {
  scheduleId: string
  vehicleId: string
  driverId: string
  startedAt: number
}

export function getPersistedDriverTracking(): PersistedTrackingState | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(ACTIVE_TRACKING_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as PersistedTrackingState
    if (!parsed?.scheduleId || !parsed?.vehicleId || !parsed?.driverId) return null
    return parsed
  } catch {
    return null
  }
}

export function clearPersistedDriverTracking(): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(ACTIVE_TRACKING_STORAGE_KEY)
  } catch {
    // Ignore storage quota/privacy errors
  }
}

// Calculate Haversine distance in meters between two lat/lng points
function calculateHaversineDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371e3 // Earth's radius in meters
  const rad = Math.PI / 180
  const dLat = (lat2 - lat1) * rad
  const dLon = (lon2 - lon1) * rad
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * rad) *
      Math.cos(lat2 * rad) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2)
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  return R * c
}

export function useDriverLocation({
  scheduleId,
  vehicleId,
  driverId,
  minDistanceMeters = 15,
  maxAccuracyThreshold = 1000,
}: UseDriverLocationOptions) {
  const [state, setState] = useState<DriverLocationState>({
    isTracking: false,
    latitude: null,
    longitude: null,
    speed: null,
    heading: null,
    accuracy: null,
    lastSyncedAt: null,
    pingCount: 0,
    error: null,
    isOnline: true,
    bufferedCount: 0,
  })

  const lastCoordsRef = useRef<{ lat: number; lng: number } | null>(null)
  const lastPayloadRef = useRef<BufferedLocation | null>(null)
  const lastTransmitTimeRef = useRef<number>(0)
  const watchIdRef = useRef<number | null>(null)
  const heartbeatIdRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const isTrackingRef = useRef<boolean>(false)
  const wasOfflineRef = useRef<boolean>(false)
  const idsRef = useRef({ scheduleId, vehicleId, driverId })
  const supabase = useMemo(() => createClient(), [])

  useEffect(() => {
    idsRef.current = { scheduleId, vehicleId, driverId }
  }, [scheduleId, vehicleId, driverId])

  const flushOfflineBuffer = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return
    const replayed = await offlineBuffer.replayAll(supabase)
    const count = await offlineBuffer.count()
    setState((prev) => ({
      ...prev,
      bufferedCount: count,
      ...(replayed > 0 ? { lastSyncedAt: new Date(), isOnline: true } : {}),
    }))
  }, [supabase])

  // Transmit location point to Supabase or buffer offline
  const transmitLocation = useCallback(
    async (payload: BufferedLocation) => {
      if (!payload.schedule_id || !payload.vehicle_id || !payload.driver_id) {
        return
      }

      lastPayloadRef.current = payload
      const isCurrentlyOnline = typeof navigator !== 'undefined' ? navigator.onLine : true

      if (!isCurrentlyOnline) {
        await offlineBuffer.push(payload)
        const count = await offlineBuffer.count()
        setState((prev) => ({ ...prev, bufferedCount: count, isOnline: false }))
        return
      }

      try {
        const { error } = await supabase.from('trip_locations').insert(payload)

        if (error) {
          throw error
        }

        lastTransmitTimeRef.current = Date.now()
        setState((prev) => ({
          ...prev,
          lastSyncedAt: new Date(),
          pingCount: prev.pingCount + 1,
          error: null,
          isOnline: true,
        }))
      } catch (err) {
        // Distinguish RLS/permission rejection from transient network failures
        const pgErr = err as { code?: string; message?: string } | null
        if (pgErr?.code === '42501') {
          setState((prev) => ({
            ...prev,
            error:
              'Not authorized to share GPS for this bus. Ensure you are allotted to this bus.',
          }))
          return
        }

        console.warn('Network upload failed, buffering locally in IndexedDB:', err)
        await offlineBuffer.push(payload)
        const count = await offlineBuffer.count()
        setState((prev) => ({ ...prev, bufferedCount: count, isOnline: false }))
      }
    },
    [supabase]
  )

  // Process raw position from HTML5 Geolocation API
  const processPosition = useCallback(
    (position: GeolocationPosition, forceTransmit = false) => {
      const { latitude, longitude, speed, heading, accuracy } = position.coords
      const now = Date.now()
      const { scheduleId: sid, vehicleId: vid, driverId: did } = idsRef.current

      // Reject extreme low-precision IP/cell-tower fixes unless manually forced
      if (!forceTransmit && accuracy && accuracy > maxAccuracyThreshold) {
        setState((prev) => ({
          ...prev,
          latitude,
          longitude,
          accuracy,
          error: `Weak GPS signal (±${Math.round(accuracy)}m). Move toward open sky for live sync...`,
        }))
        return
      }

      // Convert speed from m/s to km/h (fallback to 0 if null or negative)
      const speedKmh = speed && speed > 0 ? Math.round(speed * 3.6) : 0

      // Dynamic speed-adaptive throttle interval
      let dynamicThrottleMs = 6000
      if (speedKmh < 10) {
        dynamicThrottleMs = 15000
      } else if (speedKmh <= 30) {
        dynamicThrottleMs = 10000
      }

      let shouldTransmit = forceTransmit || !lastCoordsRef.current
      if (!shouldTransmit && lastCoordsRef.current) {
        const distanceMoved = calculateHaversineDistance(
          lastCoordsRef.current.lat,
          lastCoordsRef.current.lng,
          latitude,
          longitude
        )
        const timeElapsed = now - lastTransmitTimeRef.current

        if (distanceMoved >= minDistanceMeters && timeElapsed >= dynamicThrottleMs) {
          shouldTransmit = true
        } else if (timeElapsed >= 20000) {
          // Stationary heartbeat ping every 20 seconds so passenger map keeps showing LIVE
          shouldTransmit = true
        }
      }

      setState((prev) => ({
        ...prev,
        latitude,
        longitude,
        speed: speedKmh,
        heading: heading !== null && !isNaN(heading) ? heading : prev.heading,
        accuracy,
        error: null,
      }))

      if (shouldTransmit && sid && vid && did) {
        lastCoordsRef.current = { lat: latitude, lng: longitude }
        transmitLocation({
          schedule_id: sid,
          vehicle_id: vid,
          driver_id: did,
          latitude,
          longitude,
          speed: speedKmh,
          heading: heading !== null && !isNaN(heading) ? heading : null,
          accuracy: accuracy !== null && !isNaN(accuracy) ? accuracy : null,
          recorded_at: new Date().toISOString(),
        })
      }
    },
    [maxAccuracyThreshold, minDistanceMeters, transmitLocation]
  )

  const handlePosition = useCallback(
    (position: GeolocationPosition) => processPosition(position, false),
    [processPosition]
  )

  const handleError = useCallback((error: GeolocationPositionError) => {
    let msg = 'GPS error occurred'
    switch (error.code) {
      case error.PERMISSION_DENIED:
        msg = 'Location permission denied. Enable GPS & browser location access for this site.'
        break
      case error.POSITION_UNAVAILABLE:
        msg = 'GPS signal lost. Searching for satellite lock...'
        playGpsDisconnectCue()
        break
      case error.TIMEOUT:
        msg = 'GPS request timed out. Retrying satellite lock...'
        break
    }
    setState((prev) => ({ ...prev, error: msg }))
  }, [])

  // Immediately push one fresh GPS fix from the phone
  const sendCurrentLocationNow = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setState((prev) => ({ ...prev, error: 'Geolocation is not supported on this device.' }))
      return
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => processPosition(pos, true),
      handleError,
      {
        enableHighAccuracy: true,
        maximumAge: 3000,
        timeout: 12000,
      }
    )
  }, [processPosition, handleError])

  const attachWatch = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return
    if (watchIdRef.current !== null) return

    watchIdRef.current = navigator.geolocation.watchPosition(handlePosition, handleError, {
      enableHighAccuracy: true,
      maximumAge: 2000,
      timeout: 15000,
    })
  }, [handlePosition, handleError])

  // Start watching GPS position (idempotent) + background heartbeat loop
  const startTracking = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setState((prev) => ({ ...prev, error: 'Geolocation is not supported on this device.' }))
      return
    }

    const { scheduleId: sid, vehicleId: vid, driverId: did } = idsRef.current
    if (sid && vid && did && typeof window !== 'undefined') {
      try {
        const persisted: PersistedTrackingState = {
          scheduleId: sid,
          vehicleId: vid,
          driverId: did,
          startedAt: Date.now(),
        }
        window.localStorage.setItem(ACTIVE_TRACKING_STORAGE_KEY, JSON.stringify(persisted))
      } catch {
        // Ignore storage errors
      }
    }

    isTrackingRef.current = true

    // Immediate fix so passengers see the bus right away
    navigator.geolocation.getCurrentPosition(
      (pos) => processPosition(pos, true),
      handleError,
      {
        enableHighAccuracy: true,
        maximumAge: 5000,
        timeout: 12000,
      }
    )

    attachWatch()

    // Independent heartbeat poll helps recover when mobile browsers throttle watchPosition
    if (heartbeatIdRef.current === null) {
      heartbeatIdRef.current = setInterval(() => {
        if (!isTrackingRef.current) return
        if (typeof navigator === 'undefined' || !navigator.geolocation) return
        if (Date.now() - lastTransmitTimeRef.current >= HEARTBEAT_INTERVAL_MS) {
          navigator.geolocation.getCurrentPosition(
            (pos) => processPosition(pos, true),
            () => {
              // Silent retry on next heartbeat tick
            },
            {
              enableHighAccuracy: true,
              maximumAge: 5000,
              timeout: 12000,
            }
          )
        }
      }, HEARTBEAT_INTERVAL_MS)
    }

    setState((prev) => ({ ...prev, isTracking: true, error: null }))
  }, [attachWatch, handleError, processPosition])

  // Stop watching GPS position (clears persisted tracking session unless keepPersisted = true)
  const stopTracking = useCallback((clearPersisted = true) => {
    isTrackingRef.current = false
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current)
      watchIdRef.current = null
    }
    if (heartbeatIdRef.current !== null) {
      clearInterval(heartbeatIdRef.current)
      heartbeatIdRef.current = null
    }
    if (clearPersisted) {
      clearPersistedDriverTracking()
    }
    setState((prev) => ({ ...prev, isTracking: false }))
  }, [])

  // Manage online/offline listeners, foreground resume, pagehide buffering, and cleanup
  useEffect(() => {
    offlineBuffer.count().then((count) => {
      setState((prev) => ({ ...prev, bufferedCount: count }))
    })

    const handleOnline = async () => {
      setState((prev) => ({ ...prev, isOnline: true }))
      if (wasOfflineRef.current) {
        playGpsReconnectCue()
        wasOfflineRef.current = false
      }
      await flushOfflineBuffer()
    }

    const handleOffline = () => {
      wasOfflineRef.current = true
      playGpsDisconnectCue()
      setState((prev) => ({ ...prev, isOnline: false }))
    }

    // Re-attach GPS watch, push fresh location, and flush offline points when returning to tab
    const handleVisibilityResume = () => {
      if (document.visibilityState === 'visible' && isTrackingRef.current) {
        attachWatch()
        sendCurrentLocationNow()
        void flushOfflineBuffer()
      }
    }

    const handlePageShow = () => {
      if (isTrackingRef.current) {
        attachWatch()
        sendCurrentLocationNow()
        void flushOfflineBuffer()
      }
    }

    // Buffer the latest coordinate if mobile OS suspends or discards the tab
    const handlePageHide = () => {
      if (isTrackingRef.current && lastPayloadRef.current) {
        void offlineBuffer.push({
          ...lastPayloadRef.current,
          recorded_at: new Date().toISOString(),
        })
      }
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline)
      window.addEventListener('offline', handleOffline)
      document.addEventListener('visibilitychange', handleVisibilityResume)
      window.addEventListener('pageshow', handlePageShow)
      window.addEventListener('pagehide', handlePageHide)
    }

    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline)
        window.removeEventListener('offline', handleOffline)
        document.removeEventListener('visibilitychange', handleVisibilityResume)
        window.removeEventListener('pageshow', handlePageShow)
        window.removeEventListener('pagehide', handlePageHide)
      }
      // Preserve persisted session across route transitions (e.g., cockpit -> trip HUD)
      stopTracking(false)
    }
  }, [attachWatch, flushOfflineBuffer, sendCurrentLocationNow, stopTracking])

  return {
    ...state,
    startTracking,
    stopTracking,
    sendCurrentLocationNow,
  }
}
