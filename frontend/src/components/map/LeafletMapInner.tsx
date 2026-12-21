'use client'

import React, { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
// leaflet.css moved to globals.css to fix Next.js global CSS console error

export interface MapPoint {
  name: string
  lat: number
  lng: number
}

export interface LeafletMapInnerProps {
  scheduleId: string
  vehicleRegistration?: string
  vehicleName?: string
  currentLocation?: {
    latitude: number
    longitude: number
    heading?: number | null
    speed?: number | null
    recorded_at?: string
  } | null
  isLive?: boolean
}

interface CustomerCoords {
  latitude: number
  longitude: number
  accuracy?: number | null
}

// Default Barak Valley center (Silchar area)
const DEFAULT_CENTER: [number, number] = [24.8333, 92.7789]

export default function LeafletMapInner({
  vehicleRegistration = 'Bus',
  vehicleName = 'Transit Coach',
  currentLocation,
  isLive = true,
}: LeafletMapInnerProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null)
  const mapInstanceRef = useRef<L.Map | null>(null)
  const busMarkerRef = useRef<L.Marker | null>(null)
  const customerMarkerRef = useRef<L.Marker | null>(null)
  const hasFittedBothRef = useRef<boolean>(false)

  const [customerLocation, setCustomerLocation] = useState<CustomerCoords | null>(null)
  const [customerLocStatus, setCustomerLocStatus] = useState<
    'locating' | 'active' | 'denied' | 'unavailable'
  >('locating')

  // Initialize Map (Street + Satellite Hybrid toggle)
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return

    const initialCenter: [number, number] = currentLocation
      ? [currentLocation.latitude, currentLocation.longitude]
      : DEFAULT_CENTER

    const map = L.map(mapContainerRef.current, {
      center: initialCenter,
      zoom: 12,
      zoomControl: true,
      attributionControl: true,
    })

    // 1. Street View (OpenStreetMap)
    const streetLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    })
    streetLayer.on('tileerror', () => {}) // Graceful fallback

    // 2. Satellite Hybrid View (Esri World Imagery + Labels + Roads)
    const satelliteBase = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      {
        maxZoom: 19,
        attribution:
          'Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community',
      }
    )
    const satelliteLabels = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
      {
        maxZoom: 19,
        pane: 'overlayPane',
      }
    )
    const satelliteRoads = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
      {
        maxZoom: 19,
        pane: 'overlayPane',
      }
    )

    const satelliteHybrid = L.layerGroup([satelliteBase, satelliteRoads, satelliteLabels])

    streetLayer.addTo(map)

    const baseMaps = {
      '🗺️ Street View': streetLayer,
      '🛰️ Satellite View': satelliteHybrid,
    }
    L.control.layers(baseMaps, undefined, { position: 'topleft' }).addTo(map)

    mapInstanceRef.current = map

    requestAnimationFrame(() => {
      map.invalidateSize({ animate: false })
    })

    return () => {
      map.remove()
      mapInstanceRef.current = null
      busMarkerRef.current = null
      customerMarkerRef.current = null
      hasFittedBothRef.current = false
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Track Customer's Live Location via Browser Geolocation
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      const timer = setTimeout(() => setCustomerLocStatus('unavailable'), 0)
      return () => clearTimeout(timer)
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setCustomerLocation({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        })
        setCustomerLocStatus('active')
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setCustomerLocStatus('denied')
        } else {
          setCustomerLocStatus('unavailable')
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 5000,
        timeout: 15000,
      }
    )

    return () => {
      navigator.geolocation.clearWatch(watchId)
    }
  }, [])

  // Update Customer Location Marker (Blue pulsing pin)
  useEffect(() => {
    const map = mapInstanceRef.current
    if (!map || !customerLocation) return

    const { latitude, longitude, accuracy } = customerLocation
    const accuracyText =
      accuracy !== null && accuracy !== undefined ? `±${Math.round(accuracy)}m` : ''

    const customerIcon = L.divIcon({
      className: 'customer-live-marker',
      html: `
        <div style="position:relative; width:28px; height:28px; display:flex; align-items:center; justify-content:center;">
          <div class="customer-pulse-ring"></div>
          <div style="
            width: 24px;
            height: 24px;
            background: #0078FF;
            border: 3px solid #ffffff;
            border-radius: 50%;
            display: flex;
            align-items: center;
            justify-content: center;
            box-shadow: 0 3px 10px rgba(0, 120, 255, 0.55);
          ">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="#ffffff" aria-label="Your location">
              <circle cx="12" cy="8" r="4"/>
              <path d="M4 20c0-4 3.6-7 8-7s8 3 8 7"/>
            </svg>
          </div>
        </div>
      `,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    })

    const popupContent = `
      <div style="font-family: sans-serif; min-width: 130px;">
        <b style="color: #0056b3;">Your Location / আপনার অবস্থান</b>
        ${accuracyText ? `<br/><span style="font-size: 11px; color: #555;">Accuracy: ${accuracyText}</span>` : ''}
      </div>
    `

    if (!customerMarkerRef.current) {
      customerMarkerRef.current = L.marker([latitude, longitude], {
        icon: customerIcon,
        zIndexOffset: 900,
      })
        .addTo(map)
        .bindPopup(popupContent)

      if (!currentLocation) {
        map.setView([latitude, longitude], 14, { animate: true })
      }
    } else {
      customerMarkerRef.current.setLatLng([latitude, longitude])
      customerMarkerRef.current.setIcon(customerIcon)
      customerMarkerRef.current.setPopupContent(popupContent)
    }

    if (
      !hasFittedBothRef.current &&
      currentLocation &&
      currentLocation.latitude &&
      currentLocation.longitude
    ) {
      const bounds = L.latLngBounds([
        [latitude, longitude],
        [currentLocation.latitude, currentLocation.longitude],
      ])
      map.fitBounds(bounds, { padding: [60, 60], maxZoom: 16 })
      hasFittedBothRef.current = true
    }
  }, [customerLocation, currentLocation])

  // Update Live Bus Vehicle Marker (No route line highlighting)
  useEffect(() => {
    const map = mapInstanceRef.current
    if (!map) return

    if (!currentLocation || !currentLocation.latitude || !currentLocation.longitude) {
      return
    }

    const { latitude, longitude, heading, speed } = currentLocation
    const rot = heading && !isNaN(heading) ? Math.round(heading) : 0
    const spd = speed !== null && speed !== undefined ? Math.round(speed) : 0

    const busHtml = `
      <div style="position:relative; width:36px; height:36px; display:flex; align-items:center; justify-content:center;">
        ${isLive ? '<div class="bus-pulse-ring"></div>' : ''}
        <div style="
          width: 34px;
          height: 34px;
          background: #001712;
          border: 2px solid ${isLive ? '#00E676' : '#FFB300'};
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          box-shadow: 0 4px 14px rgba(0,0,0,0.5);
          transform: rotate(${rot}deg);
          transition: transform 0.4s ease-out;
        ">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="${isLive ? '#00E676' : '#FFB300'}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-label="Bus">
            <path d="M8 6v6"/>
            <path d="M15 6v6"/>
            <path d="M2 12h19.6"/>
            <path d="M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3"/>
            <circle cx="7" cy="18" r="2"/>
            <path d="M9 18h5"/>
            <circle cx="16" cy="18" r="2"/>
          </svg>
        </div>
      </div>
    `

    const busIcon = L.divIcon({
      className: 'bus-live-marker',
      html: busHtml,
      iconSize: [36, 36],
      iconAnchor: [18, 18],
    })

    const popupContent = `
      <div style="font-family: sans-serif; min-width: 140px;">
        <b style="color: #004D40;">${vehicleName}</b><br/>
        <span style="font-size: 11px; color: #555;">${vehicleRegistration}</span><br/>
        <hr style="margin: 4px 0; border: none; border-top: 1px solid #ddd;"/>
        <b>Speed:</b> ${spd} km/h<br/>
        <b>Status:</b> ${isLive ? '<span style="color: #16a34a;">● Live Transmitting</span>' : '<span style="color: #ea580c;">⚠️ Signal Paused</span>'}
      </div>
    `

    if (!busMarkerRef.current) {
      busMarkerRef.current = L.marker([latitude, longitude], {
        icon: busIcon,
        zIndexOffset: 1000,
      })
        .addTo(map)
        .bindPopup(popupContent)

      if (customerLocation && !hasFittedBothRef.current) {
        const bounds = L.latLngBounds([
          [latitude, longitude],
          [customerLocation.latitude, customerLocation.longitude],
        ])
        map.fitBounds(bounds, { padding: [60, 60], maxZoom: 16 })
        hasFittedBothRef.current = true
      } else {
        map.setView([latitude, longitude], 14, { animate: true })
      }
    } else {
      busMarkerRef.current.setLatLng([latitude, longitude])
      busMarkerRef.current.setIcon(busIcon)
      busMarkerRef.current.setPopupContent(popupContent)
      if (!map.getBounds().contains([latitude, longitude])) {
        map.panTo([latitude, longitude], { animate: true })
      }
    }
  }, [currentLocation, customerLocation, isLive, vehicleName, vehicleRegistration])

  // Recenter to Bus
  const handleRecenterBus = () => {
    const map = mapInstanceRef.current
    if (!map) return

    if (currentLocation && currentLocation.latitude && currentLocation.longitude) {
      map.setView([currentLocation.latitude, currentLocation.longitude], 15, { animate: true })
      return
    }

    if (customerLocation) {
      map.setView([customerLocation.latitude, customerLocation.longitude], 15, { animate: true })
    }
  }

  // Recenter to Customer
  const handleRecenterCustomer = () => {
    const map = mapInstanceRef.current
    if (!map || !customerLocation) return
    map.setView([customerLocation.latitude, customerLocation.longitude], 15, { animate: true })
  }

  return (
    <div
      className="relative w-full rounded-2xl overflow-hidden bg-[#001712]"
      style={{ height: '450px' }}
    >
      {/* Map Surface Container */}
      <div
        ref={mapContainerRef}
        style={{ width: '100%', height: '100%', zIndex: 1 }}
      />

      {/* Map Overlay Controls */}
      <div className="absolute top-4 right-4 z-[500] flex flex-col gap-2 items-end">
        <button
          type="button"
          onClick={handleRecenterBus}
          className="flex items-center gap-2 bg-[#001712]/90 hover:bg-[#002b22] text-[#00E676] border border-[#00E676]/40 px-3 py-2 rounded-xl text-xs font-bold shadow-lg backdrop-blur-md transition-all active:scale-95"
          title="Recenter Map to Bus Location"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="10" />
            <line x1="22" y1="12" x2="18" y2="12" />
            <line x1="6" y1="12" x2="2" y2="12" />
            <line x1="12" y1="6" x2="12" y2="2" />
            <line x1="12" y1="22" x2="12" y2="18" />
          </svg>
          Recenter Bus / বাসের অবস্থান
        </button>

        {customerLocation ? (
          <button
            type="button"
            onClick={handleRecenterCustomer}
            className="flex items-center gap-2 bg-[#001712]/90 hover:bg-[#00243d] text-[#60b2ff] border border-[#0078FF]/50 px-3 py-2 rounded-xl text-xs font-bold shadow-lg backdrop-blur-md transition-all active:scale-95"
            title="Recenter Map to Your Location"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M12 2v3" />
              <path d="M12 19v3" />
              <path d="M2 12h3" />
              <path d="M19 12h3" />
            </svg>
            My Location / আমার অবস্থান
          </button>
        ) : customerLocStatus === 'denied' ? (
          <div className="bg-[#001712]/85 text-amber-300 border border-amber-400/30 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold backdrop-blur-md shadow">
            Enable location to see your pin
          </div>
        ) : null}
      </div>

      {/* Live Status Pill at Bottom Left */}
      <div className="absolute bottom-4 left-4 z-[500] bg-[#001712]/90 backdrop-blur-md border border-[#00E676]/30 px-3 py-1.5 rounded-full flex items-center gap-2 text-xs text-white shadow-lg">
        <span className={`w-2.5 h-2.5 rounded-full ${isLive ? 'bg-[#00E676] animate-pulse' : 'bg-[#FFB300]'}`} />
        <span className="font-mono font-semibold">
          {!currentLocation ? 'NO GPS FIX' : isLive ? 'GPS ACTIVE' : 'SIGNAL PAUSED'}
        </span>
        {currentLocation?.speed !== undefined && currentLocation?.speed !== null && (
          <span className="text-[#00E676] font-mono border-l border-white/20 pl-2">
            {Math.round(currentLocation.speed)} km/h
          </span>
        )}
      </div>
    </div>
  )
}
