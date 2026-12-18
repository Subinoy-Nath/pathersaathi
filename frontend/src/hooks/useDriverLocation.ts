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
  maxAccuracyThreshold?: number // default: 250m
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
  const lastTransmitTimeRef = useRef<number>(0)
  const watchIdRef = useRef<number | null>(null)
  const wasOfflineRef = useRef<boolean>(false)
  const idsRef = useRef({ scheduleId, vehicleId, driverId })
  const supabase = useMemo(() => createClient(), [])

  useEffect(() => {
    idsRef.current = { scheduleId, vehicleId, driverId }
  }, [scheduleId, vehicleId, driverId])

  // Transmit location point to Supabase or buffer offline
  const transmitLocation = useCallback(
    async (payload: BufferedLocation) => {
      if (!payload.schedule_id || !payload.vehicle_id || !payload.driver_id) {
        return
      }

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

  // Start watching GPS position (idempotent)
  const startTracking = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setState((prev) => ({ ...prev, error: 'Geolocation is not supported on this device.' }))
      return
    }

    if (watchIdRef.current !== null) {
      return
    }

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

    watchIdRef.current = navigator.geolocation.watchPosition(handlePosition, handleError, {
      enableHighAccuracy: true,
      maximumAge: 2000,
      timeout: 15000,
    })

    setState((prev) => ({ ...prev, isTracking: true, error: null }))
  }, [handlePosition, handleError, processPosition])

  // Stop watching GPS position
  const stopTracking = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current)
      watchIdRef.current = null
    }
    setState((prev) => ({ ...prev, isTracking: false }))
  }, [])

  // Manage online/offline network listeners and initial buffered count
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
      await offlineBuffer.replayAll(supabase)
      const count = await offlineBuffer.count()
      setState((prev) => ({ ...prev, bufferedCount: count }))
    }

    const handleOffline = () => {
      wasOfflineRef.current = true
      playGpsDisconnectCue()
      setState((prev) => ({ ...prev, isOnline: false }))
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline)
      window.addEventListener('offline', handleOffline)
    }

    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline)
        window.removeEventListener('offline', handleOffline)
      }
      stopTracking()
    }
  }, [supabase, stopTracking])

  return {
    ...state,
    startTracking,
    stopTracking,
    sendCurrentLocationNow,
  }
}
