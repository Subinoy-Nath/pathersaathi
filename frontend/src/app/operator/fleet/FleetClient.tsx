'use client'

import { useState, useMemo, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/utils/supabase/client'
import {
  upsertVehicle,
  upsertRoute,
  deleteRoute,
  addLocation,
  deleteLocation,
  upsertSchedule,
  updateScheduleTimes,
  changeScheduleBus,
  upsertRouteStops,
  createRecurringScheduleTemplate,
  toggleTemplateStatus,
  deleteRecurringScheduleTemplate,
  deleteAllRecurringTemplates,
  pauseScheduleRun,
  resumeScheduleRun,
  triggerRollingSchedules,
  deleteScheduleRun,
  clearAllScheduledRuns,
  assignDriverToSchedule,
  assignDriverToTemplate,
  assignDriverToVehicle,
  addDriverAccount,
  removeDriver,
  toggleVehicleSeatBooking,
  updateVehiclesAdvanceBookingLimit,
  uploadVehicleGalleryPhoto,
  cleanupUploadedVehiclePhotos
} from './actions'
import Link from 'next/link'
import { getVehicleImages } from '@/lib/vehicleImages'
import {
  MAX_ADVANCE_BOOKING_DAYS,
  MIN_ADVANCE_BOOKING_DAYS,
  addCalendarDays,
  formatAdvanceBookingLimitLabel,
  formatIstDisplayDate,
  normalizeAdvanceBookingDays,
  parseAdvanceBookingDaysInput,
} from '@/lib/advanceBooking'
import SeatLayoutEditor from '@/components/operator/SeatLayoutEditor'
import EditVehicleModal from '@/components/operator/EditVehicleModal'
import VehiclePhotoUploadField, { type VehiclePhotoItem } from '@/components/operator/VehiclePhotoUploadField'
import OperatorVehicleImageSlider from '@/components/operator/OperatorVehicleImageSlider'

export type DriverUser = {
  id: string
  name: string
  phone_number?: string | null
  email?: string | null
  verification_status?: string | null
}

export type RouteStopItem = {
  id?: string
  location_id?: string | null
  custom_name?: string | null
  stop_order?: number
  locations?: { name: string } | null
}

type FleetClientProps = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  vehicles: any[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ownedRoutes: any[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  globalRoutes: any[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  allRoutes: any[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  locations: any[]
  ownedLocationIds?: string[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  templates: any[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  schedules: any[]
  drivers?: DriverUser[]
  isVerified: boolean
  todayIstStr?: string
}

const DAYS_MAP = [
  { id: 1, label: 'Mon' },
  { id: 2, label: 'Tue' },
  { id: 3, label: 'Wed' },
  { id: 4, label: 'Thu' },
  { id: 5, label: 'Fri' },
  { id: 6, label: 'Sat' },
  { id: 0, label: 'Sun' },
]

const PRESET_REASONS = [
  'Mechanical Breakdown',
  'Road Blockage',
  'Driver Unavailability',
  'Other (Custom reason)',
]

function toIstHHMM(value?: string | null): string {
  if (!value) return ''
  const trimmed = value.trim()
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(trimmed)) {
    const [h, m] = trimmed.split(':')
    return `${String(Number(h)).padStart(2, '0')}:${m}`
  }
  const dt = new Date(trimmed)
  if (isNaN(dt.getTime())) return ''
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(dt)
}

function addMinutesToHHMM(hhmm: string, mins: number): string {
  if (!/^\d{2}:\d{2}$/.test(hhmm)) return ''
  const [h, m] = hhmm.split(':').map(Number)
  const total = ((h * 60 + m + mins) % 1440 + 1440) % 1440
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

function computeDurationInfo(times: Array<{ time: string }>): { mins: number; overnight: boolean } | null {
  if (times.length < 2) return null
  const first = times[0].time
  const last = times[times.length - 1].time
  if (!/^\d{2}:\d{2}$/.test(first) || !/^\d{2}:\d{2}$/.test(last)) return null
  const [fh, fm] = first.split(':').map(Number)
  const [lh, lm] = last.split(':').map(Number)
  let diff = (lh * 60 + lm) - (fh * 60 + fm)
  const overnight = diff <= 0
  if (overnight) diff += 1440
  return { mins: diff, overnight }
}

function getIstDateKey(value?: string | null): string {
  if (!value) return ''
  const dt = new Date(value)
  if (isNaN(dt.getTime())) return ''
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(dt)
}

function getNextIstDateKey(dateKey: string, offsetDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays))
  return dt.toISOString().slice(0, 10)
}

function formatScheduleDateInfo(
  value: string | null | undefined,
  todayIst: string,
  tomorrowIst: string
): {
  dateKey: string
  dateLabel: string
  weekdayLabel: string
  relativeLabel: 'Today' | 'Tomorrow' | 'Past' | null
} | null {
  if (!value) return null
  const dt = new Date(value)
  if (isNaN(dt.getTime())) return null

  const dateKey = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(dt)

  const dateLabel = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(dt)

  const weekdayLabel = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
  }).format(dt)

  let relativeLabel: 'Today' | 'Tomorrow' | 'Past' | null = null
  if (dateKey === todayIst) relativeLabel = 'Today'
  else if (dateKey === tomorrowIst) relativeLabel = 'Tomorrow'
  else if (dateKey < todayIst) relativeLabel = 'Past'

  return { dateKey, dateLabel, weekdayLabel, relativeLabel }
}

export default function FleetClient({
  vehicles,
  ownedRoutes,
  globalRoutes,
  allRoutes,
  locations,
  ownedLocationIds = [],
  templates,
  schedules,
  drivers = [],
  isVerified,
  todayIstStr,
}: FleetClientProps) {
  const router = useRouter()
  const sortedVehicles = useMemo(() => {
    return [...(vehicles || [])].sort((a, b) =>
      (a.name || '').localeCompare(b.name || '', undefined, { numeric: true, sensitivity: 'base' })
    )
  }, [vehicles])
  const [activeTab, setActiveTab] = useState<'vehicles' | 'routes' | 'schedules'>('schedules')
  const [scheduleSubTab, setScheduleSubTab] = useState<'runs' | 'templates'>('runs')

  // Modals & forms state
  const [showVehicleForm, setShowVehicleForm] = useState(false)
  const [showAddDriverForm, setShowAddDriverForm] = useState(false)
  const [driverToDelete, setDriverToDelete] = useState<DriverUser | null>(null)
  const [deleteDriverError, setDeleteDriverError] = useState<string | null>(null)
  const [removedDriverIds, setRemovedDriverIds] = useState<string[]>([])
  const [allottingVehicleId, setAllottingVehicleId] = useState<string | null>(null)

  const activeDrivers = useMemo(
    () => drivers.filter((d) => !removedDriverIds.includes(d.id)),
    [drivers, removedDriverIds]
  )
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [editingLayoutVehicle, setEditingLayoutVehicle] = useState<any | null>(null)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [editingDetailsVehicle, setEditingDetailsVehicle] = useState<any | null>(null)
  const [showRouteForm, setShowRouteForm] = useState(false)
  const [showSingleScheduleForm, setShowSingleScheduleForm] = useState(false)
  const [showTemplateModal, setShowTemplateModal] = useState(false)
  const [deleteAllModalMode, setDeleteAllModalMode] = useState<'runs' | 'templates' | null>(null)
  const [deleteAllIncludeRelated, setDeleteAllIncludeRelated] = useState(false)

  // Edit schedule / template times modal state
  const [editTimesTarget, setEditTimesTarget] = useState<{
    scheduleId?: string | null
    templateId?: string | null
    hasTemplateSeries: boolean
    vehicleName: string
    routeLabel: string
    stationTimes: Array<{ name: string; stop_order: number; time: string }>
    applyToSeries: boolean
  } | null>(null)
  const [editTimesError, setEditTimesError] = useState<string | null>(null)

  // Change bus for selected schedule modal state
  const [changeBusTarget, setChangeBusTarget] = useState<{
    scheduleId: string
    currentVehicleId: string
    currentVehicleName: string
    currentVehicleReg: string | null
    routeLabel: string
    departureLabel: string
    bookedSeats: number
    newVehicleId: string
    reason: string
  } | null>(null)
  const [changeBusError, setChangeBusError] = useState<string | null>(null)

  // ── Intermediate stops state ──────────────────────────────────────────────
  // Stops being built in the "Add Route" form
  type StopEntry = { location_id: string | null; custom_name: string }
  const [newRouteStops, setNewRouteStops] = useState<StopEntry[]>([])

  // Which owned-route card has its stop editor open, and its current working stops
  const [editStopsRouteId, setEditStopsRouteId] = useState<string | null>(null)
  const [editingStops, setEditingStops] = useState<StopEntry[]>([])
  const [routeToDelete, setRouteToDelete] = useState<{ id: string; label: string } | null>(null)
  const [showAddLocationModal, setShowAddLocationModal] = useState(false)
  const [newLocationName, setNewLocationName] = useState('')
  const [newLocationDesc, setNewLocationDesc] = useState('')
  const [addLocationError, setAddLocationError] = useState<string | null>(null)
  const [extraLocations, setExtraLocations] = useState<Array<{ id: string; name: string; description?: string | null }>>([])
  const [addedOwnedLocationIds, setAddedOwnedLocationIds] = useState<string[]>([])
  const [removedLocationIds, setRemovedLocationIds] = useState<string[]>([])
  const [locationToDelete, setLocationToDelete] = useState<{ id: string; name: string } | null>(null)
  const [deleteLocationError, setDeleteLocationError] = useState<string | null>(null)

  const removedLocationIdSet = useMemo(() => new Set(removedLocationIds), [removedLocationIds])

  const ownedLocationIdSet = useMemo(() => {
    const set = new Set<string>(ownedLocationIds)
    for (const id of addedOwnedLocationIds) {
      set.add(id)
    }
    for (const id of removedLocationIds) {
      set.delete(id)
    }
    return set
  }, [ownedLocationIds, addedOwnedLocationIds, removedLocationIds])

  const availableLocations = useMemo(() => {
    const map = new Map<string, { id: string; name: string; description?: string | null }>()
    for (const loc of locations || []) {
      if (!removedLocationIdSet.has(loc.id)) {
        map.set(loc.id, loc)
      }
    }
    for (const loc of extraLocations) {
      if (!removedLocationIdSet.has(loc.id)) {
        map.set(loc.id, loc)
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' })
    )
  }, [locations, extraLocations, removedLocationIdSet])

  const ownedLocations = useMemo(
    () => availableLocations.filter((loc) => ownedLocationIdSet.has(loc.id)),
    [availableLocations, ownedLocationIdSet]
  )
  // ──────────────────────────────────────────────────────────────────────────

  // Pause run modal state
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [selectedScheduleToPause, setSelectedScheduleToPause] = useState<any | null>(null)
  const [selectedPauseReasonPreset, setSelectedPauseReasonPreset] = useState(PRESET_REASONS[0])
  const [customPauseReasonText, setCustomPauseReasonText] = useState('')
  const [broadcastAlertToHomepage, setBroadcastAlertToHomepage] = useState(true)
  const [customAlertMessage, setCustomAlertMessage] = useState('')

  // Template creation form state
  const [selectedDays, setSelectedDays] = useState<number[]>([1, 2, 3, 4, 5, 6, 0])
  const [templateVehicleId, setTemplateVehicleId] = useState('')
  const [templateRouteId, setTemplateRouteId] = useState('')
  const [templateBaseFare, setTemplateBaseFare] = useState(120)
  const [templateTotalSeats, setTemplateTotalSeats] = useState(32)
  const [templateDriverId, setTemplateDriverId] = useState('')

  const resolvedTodayIst = useMemo(
    () =>
      todayIstStr ||
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date()),
    [todayIstStr]
  )
  const tomorrowIstStr = useMemo(() => getNextIstDateKey(resolvedTodayIst, 1), [resolvedTodayIst])

  const [scheduleDateFilter, setScheduleDateFilter] = useState('')

  // Show every scheduled departure run with its date so operators can pause or delete per date
  const sortedSchedules = useMemo(() => {
    return [...schedules].sort((a, b) => {
      const ta = new Date(a.departure_time).getTime()
      const tb = new Date(b.departure_time).getTime()
      if (isNaN(ta) && isNaN(tb)) return 0
      if (isNaN(ta)) return 1
      if (isNaN(tb)) return -1
      return ta - tb
    })
  }, [schedules])

  const filteredSchedules = useMemo(() => {
    if (!scheduleDateFilter) return sortedSchedules
    return sortedSchedules.filter((s) => getIstDateKey(s.departure_time) === scheduleDateFilter)
  }, [sortedSchedules, scheduleDateFilter])

  // Pagination for scheduled departures
  const [schedulePage, setSchedulePage] = useState(1)
  const schedulesPerPage = 10
  const totalSchedulePages = Math.max(1, Math.ceil(filteredSchedules.length / schedulesPerPage))
  const currentSchedulePage = Math.min(schedulePage, totalSchedulePages)
  const paginatedSchedules = filteredSchedules.slice(
    (currentSchedulePage - 1) * schedulesPerPage,
    currentSchedulePage * schedulesPerPage
  )

  const [templateDrivers, setTemplateDrivers] = useState<Record<string, string | null>>({})
  const [scheduleDrivers, setScheduleDrivers] = useState<Record<string, string | null>>({})

  const [prevTemplates, setPrevTemplates] = useState(templates)
  const [prevSchedules, setPrevSchedules] = useState(schedules)

  if (templates !== prevTemplates || schedules !== prevSchedules) {
    setPrevTemplates(templates)
    setPrevSchedules(schedules)
    setTemplateDrivers({})
    setScheduleDrivers({})
  }

  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<{ success?: boolean; error?: string; message?: string } | null>(null)
  const [togglingSeatBookingId, setTogglingSeatBookingId] = useState<string | null>(null)
  const [seatBookingOverrides, setSeatBookingOverrides] = useState<Record<string, boolean>>({})
  const [advanceLimitOverrides, setAdvanceLimitOverrides] = useState<Record<string, number | null>>({})
  const [advanceScope, setAdvanceScope] = useState<'all' | 'selected'>('all')
  const [selectedAdvanceVehicleIds, setSelectedAdvanceVehicleIds] = useState<string[]>([])
  const [advanceLimitMode, setAdvanceLimitMode] = useState<'limited' | 'unlimited'>('limited')
  const [advanceDaysInput, setAdvanceDaysInput] = useState<string>('2')
  const [applyingAdvanceLimit, setApplyingAdvanceLimit] = useState(false)
  const [updatingAdvanceVehicleId, setUpdatingAdvanceVehicleId] = useState<string | null>(null)
  const [addBusPhotoItems, setAddBusPhotoItems] = useState<VehiclePhotoItem[]>([])
  const [addBusPhotoError, setAddBusPhotoError] = useState<string | null>(null)
  const [addBusPhotoKey, setAddBusPhotoKey] = useState(0)

  useEffect(() => {
    const supabase = createClient()
    const channel = supabase
      .channel('operator-vehicles-seat-booking')
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'vehicles' },
        (payload) => {
          const updated = payload.new as {
            id?: string
            seat_booking_enabled?: boolean
            advance_booking_days?: number | null
          }
          if (!updated?.id) return
          if (typeof updated.seat_booking_enabled === 'boolean') {
            setSeatBookingOverrides((prev) => ({
              ...prev,
              [updated.id!]: updated.seat_booking_enabled!,
            }))
          }
          if ('advance_booking_days' in updated) {
            setAdvanceLimitOverrides((prev) => ({
              ...prev,
              [updated.id!]: normalizeAdvanceBookingDays(updated.advance_booking_days),
            }))
          }
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [])

  const getEffectiveAdvanceBookingDays = (vehicle: {
    id: string
    advance_booking_days?: number | null
  }): number | null => {
    if (vehicle.id in advanceLimitOverrides) {
      return advanceLimitOverrides[vehicle.id]
    }
    return normalizeAdvanceBookingDays(vehicle.advance_booking_days)
  }

  const toggleAdvanceVehicleSelection = (vehicleId: string) => {
    setSelectedAdvanceVehicleIds((prev) =>
      prev.includes(vehicleId) ? prev.filter((id) => id !== vehicleId) : [...prev, vehicleId]
    )
  }

  const handleApplyAdvanceLimit = async () => {
    if (applyingAdvanceLimit) return
    setResult(null)

    let targetDays: number | null = null
    if (advanceLimitMode === 'limited') {
      const parsed = parseAdvanceBookingDaysInput(advanceDaysInput)
      if (!parsed.valid || parsed.days === null) {
        setResult({
          error: parsed.valid
            ? `Please enter a whole number between ${MIN_ADVANCE_BOOKING_DAYS} and ${MAX_ADVANCE_BOOKING_DAYS} days, or choose "No Limit".`
            : parsed.error,
        })
        return
      }
      targetDays = parsed.days
    }

    if (advanceScope === 'selected' && selectedAdvanceVehicleIds.length === 0) {
      setResult({ error: 'Please select at least one bus to apply this advance booking limit.' })
      return
    }

    setApplyingAdvanceLimit(true)
    try {
      const res = await updateVehiclesAdvanceBookingLimit({
        scope: advanceScope,
        vehicleIds: advanceScope === 'selected' ? selectedAdvanceVehicleIds : undefined,
        advanceBookingDays: targetDays,
      })

      if (!res.success) {
        setResult({ error: res.error || 'Could not update advance seat booking limit.' })
      } else {
        const updatedIds = res.updated_vehicle_ids || []
        if (updatedIds.length > 0) {
          setAdvanceLimitOverrides((prev) => {
            const next = { ...prev }
            for (const id of updatedIds) {
              next[id] = res.advance_booking_days ?? null
            }
            return next
          })
        }
        const label = formatAdvanceBookingLimitLabel(res.advance_booking_days)
        const count = res.updated_count ?? updatedIds.length
        setResult({
          success: true,
          message: `Advance seat booking set to "${label}" for ${count} ${count === 1 ? 'bus' : 'buses'}.`,
        })
        router.refresh()
      }
    } catch {
      setResult({ error: 'Unexpected error updating advance seat booking limit.' })
    } finally {
      setApplyingAdvanceLimit(false)
    }
  }

  const handleSingleVehicleAdvanceLimitChange = async (
    vehicleId: string,
    rawValue: string
  ) => {
    if (updatingAdvanceVehicleId === vehicleId) return
    const currentVehicle = sortedVehicles.find((v) => v.id === vehicleId)
    const previousLimit = currentVehicle ? getEffectiveAdvanceBookingDays(currentVehicle) : null
    const nextLimit = rawValue === 'unlimited' ? null : Number(rawValue)

    if (nextLimit !== null && (!Number.isInteger(nextLimit) || nextLimit < 0 || nextLimit > MAX_ADVANCE_BOOKING_DAYS)) {
      return
    }

    setUpdatingAdvanceVehicleId(vehicleId)
    setResult(null)
    setAdvanceLimitOverrides((prev) => ({ ...prev, [vehicleId]: nextLimit }))
    try {
      const res = await updateVehiclesAdvanceBookingLimit({
        scope: 'selected',
        vehicleIds: [vehicleId],
        advanceBookingDays: nextLimit,
      })
      if (!res.success) {
        setAdvanceLimitOverrides((prev) => ({ ...prev, [vehicleId]: previousLimit }))
        setResult({ error: res.error || 'Could not update advance booking limit.' })
      } else {
        setResult({
          success: true,
          message: `Updated ${currentVehicle?.name || 'bus'} advance booking to "${formatAdvanceBookingLimitLabel(nextLimit)}".`,
        })
        router.refresh()
      }
    } catch {
      setAdvanceLimitOverrides((prev) => ({ ...prev, [vehicleId]: previousLimit }))
      setResult({ error: 'Unexpected error updating advance booking limit.' })
    } finally {
      setUpdatingAdvanceVehicleId(null)
    }
  }

  const handleToggleSeatBooking = async (vehicleId: string, currentEnabled: boolean) => {
    if (togglingSeatBookingId === vehicleId) return
    const nextEnabled = !currentEnabled
    setTogglingSeatBookingId(vehicleId)
    setResult(null)
    setSeatBookingOverrides((prev) => ({ ...prev, [vehicleId]: nextEnabled }))
    try {
      const res = await toggleVehicleSeatBooking(vehicleId, nextEnabled)
      if (!res.success) {
        setSeatBookingOverrides((prev) => ({ ...prev, [vehicleId]: currentEnabled }))
        setResult({ error: res.error || 'Could not update seat booking setting.' })
      } else {
        setResult({ success: true })
        router.refresh()
      }
    } catch {
      setSeatBookingOverrides((prev) => ({ ...prev, [vehicleId]: currentEnabled }))
      setResult({ error: 'Unexpected error updating seat booking setting.' })
    } finally {
      setTogglingSeatBookingId(null)
    }
  }

  // Single schedule form — per-station times
  type StationTime = { name: string; stop_order: number; time: string }
  const [singleSchedRouteId, setSingleSchedRouteId] = useState('')
  const [stationTimes, setStationTimes] = useState<StationTime[]>([])
  const [templateStationTimes, setTemplateStationTimes] = useState<StationTime[]>([])

  const buildStationTimesForRoute = (routeId: string, originTime = ''): StationTime[] => {
    const route = allRoutes.find((r) => r.id === routeId)
    if (!route) return []
    const stops: RouteStopItem[] = ((route.route_stops as RouteStopItem[]) || []).sort(
      (a, b) => (a.stop_order ?? 0) - (b.stop_order ?? 0)
    )
    return [
      { name: route.origin?.name || 'Origin', stop_order: 0, time: originTime },
      ...stops.map((s, i: number) => ({
        name: s.locations?.name || s.custom_name || `Stop ${i + 1}`,
        stop_order: i + 1,
        time: '',
      })),
      { name: route.destination?.name || 'Destination', stop_order: stops.length + 1, time: '' },
    ]
  }

  const computeDurationMinutes = (originTime: string, destTime: string): number | null => {
    if (!/^\d{1,2}:\d{2}$/.test(originTime) || !/^\d{1,2}:\d{2}$/.test(destTime)) return null
    const [oh, om] = originTime.split(':').map(Number)
    const [dh, dm] = destTime.split(':').map(Number)
    if (oh > 23 || om > 59 || dh > 23 || dm > 59) return null
    let diff = (dh * 60 + dm) - (oh * 60 + om)
    if (diff <= 0) diff += 24 * 60
    return diff
  }

  const handleTemplateRouteChange = (routeId: string) => {
    setTemplateRouteId(routeId)
    setTemplateStationTimes(buildStationTimesForRoute(routeId))
  }

  const handleTemplateStationTimeChange = (idx: number, nextTime: string) => {
    setTemplateStationTimes((prev) =>
      prev.map((s, i) => (i === idx ? { ...s, time: nextTime } : s))
    )
  }

  const openTemplateModal = () => {
    setShowTemplateModal(true)
    if (sortedVehicles.length > 0 && !templateVehicleId) {
      setTemplateVehicleId(sortedVehicles[0].id)
      setTemplateTotalSeats(sortedVehicles[0].capacity_seats)
    }
    const targetRouteId = templateRouteId || (allRoutes.length > 0 ? allRoutes[0].id : '')
    if (targetRouteId) {
      if (!templateRouteId) setTemplateRouteId(targetRouteId)
      setTemplateStationTimes(buildStationTimesForRoute(targetRouteId))
    }
  }

  // Handlers
  const handleVehicleSubmit = async (formData: FormData) => {
    if (addBusPhotoError) {
      setResult({ error: addBusPhotoError })
      return
    }
    setLoading(true)
    setResult(null)
    const uploadedUrls: string[] = []
    try {
      for (const item of addBusPhotoItems) {
        if (item.kind === 'new' && item.file) {
          const uploadData = new FormData()
          uploadData.set('photo', item.file)
          const uploadRes = await uploadVehicleGalleryPhoto(uploadData)
          if (!uploadRes.success || !uploadRes.publicUrl) {
            if (uploadedUrls.length > 0) {
              await cleanupUploadedVehiclePhotos(uploadedUrls)
            }
            setResult({ error: uploadRes.error || `Failed to upload "${item.file.name}".` })
            setLoading(false)
            return
          }
          uploadedUrls.push(uploadRes.publicUrl)
        }
      }

      formData.delete('photo')
      formData.set('image_urls', JSON.stringify(uploadedUrls))

      const res = await upsertVehicle(formData)
      setResult(res)
      if (res.success) {
        setShowVehicleForm(false)
        setAddBusPhotoItems([])
        setAddBusPhotoError(null)
        setAddBusPhotoKey((k) => k + 1)
        router.refresh()
      } else if (uploadedUrls.length > 0) {
        await cleanupUploadedVehiclePhotos(uploadedUrls)
      }
    } catch {
      if (uploadedUrls.length > 0) {
        await cleanupUploadedVehiclePhotos(uploadedUrls).catch(() => {})
      }
      setResult({ error: 'An unexpected error occurred.' })
    }
    setLoading(false)
  }

  const handleAddDriverSubmit = async (formData: FormData) => {
    setLoading(true)
    setResult(null)
    try {
      const res = await addDriverAccount(formData)
      setResult(res)
      if (res.success) {
        if (res.driverId) {
          setRemovedDriverIds((prev) => prev.filter((id) => id !== res.driverId))
        }
        setShowAddDriverForm(false)
        router.refresh()
      }
    } catch {
      setResult({ error: 'An unexpected error occurred while adding driver.' })
    }
    setLoading(false)
  }

  const handleConfirmDeleteDriver = async () => {
    if (!driverToDelete) return
    const target = driverToDelete
    setLoading(true)
    setDeleteDriverError(null)
    try {
      const res = await removeDriver(target.id)
      if (res.success) {
        setRemovedDriverIds((prev) => (prev.includes(target.id) ? prev : [...prev, target.id]))
        setTemplateDrivers((prev) => {
          const next = { ...prev }
          for (const key of Object.keys(next)) {
            if (next[key] === target.id) next[key] = null
          }
          return next
        })
        setScheduleDrivers((prev) => {
          const next = { ...prev }
          for (const key of Object.keys(next)) {
            if (next[key] === target.id) next[key] = null
          }
          return next
        })
        if (templateDriverId === target.id) {
          setTemplateDriverId('')
        }
        setDriverToDelete(null)
        setDeleteDriverError(null)
        setResult({ success: true, message: res.message })
        router.refresh()
      } else {
        setDeleteDriverError(res.error || 'Failed to remove driver.')
      }
    } catch {
      setDeleteDriverError('Failed to remove driver. Please try again.')
    }
    setLoading(false)
  }

  const handleAssignVehicleDriver = async (vehicleId: string, driverId: string) => {
    setAllottingVehicleId(vehicleId)
    setResult(null)
    try {
      const res = await assignDriverToVehicle(vehicleId, driverId || null)
      setResult(res)
      if (res.success) {
        router.refresh()
      }
    } catch {
      setResult({ error: 'Failed to allot driver to bus.' })
    }
    setAllottingVehicleId(null)
  }

  const handleRouteSubmit = async (formData: FormData) => {
    setLoading(true)
    setResult(null)
    try {
      const res = await upsertRoute(formData)
      if (!res.success) {
        setResult(res)
        setLoading(false)
        return
      }

      const validStops = newRouteStops
        .map((s) => ({
          location_id: s.location_id || null,
          custom_name: s.custom_name?.trim() || null,
        }))
        .filter((s) => Boolean(s.location_id || s.custom_name))

      if (res.routeId && validStops.length > 0) {
        const stopsRes = await upsertRouteStops(res.routeId, validStops)
        if (!stopsRes.success) {
          setShowRouteForm(false)
          setNewRouteStops([])
          router.refresh()
          setResult({
            error: `Route created, but failed to save stops: ${stopsRes.error || 'Please add them using Edit Stops.'}`,
          })
          setLoading(false)
          return
        }
      }

      setShowRouteForm(false)
      setNewRouteStops([])
      setResult({
        success: true,
        message:
          validStops.length > 0
            ? `Route created with ${validStops.length} stop${validStops.length === 1 ? '' : 's'}.`
            : 'Route created successfully.',
      })
      router.refresh()
    } catch {
      setResult({ error: 'An unexpected error occurred.' })
    }
    setLoading(false)
  }

  // Save stops for an existing owned route
  const handleAddLocationSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setAddLocationError(null)
    const trimmedName = newLocationName.trim()
    if (trimmedName.length < 2) {
      setAddLocationError('Destination name must be at least 2 characters.')
      return
    }
    setLoading(true)
    try {
      const formData = new FormData()
      formData.set('name', trimmedName)
      formData.set('description', newLocationDesc.trim())
      const res = await addLocation(formData)
      if (res.success && res.location) {
        const added = res.location
        setRemovedLocationIds((prev) => prev.filter((id) => id !== added.id))
        setAddedOwnedLocationIds((prev) => (prev.includes(added.id) ? prev : [...prev, added.id]))
        setExtraLocations((prev) => [...prev.filter((l) => l.id !== added.id), added])
        setNewLocationName('')
        setNewLocationDesc('')
        setShowAddLocationModal(false)
        setResult({ success: true, message: res.message })
        router.refresh()
      } else {
        setAddLocationError(res.error || 'Failed to add destination.')
      }
    } catch {
      setAddLocationError('Failed to add destination. Please try again.')
    }
    setLoading(false)
  }

  const handleConfirmDeleteLocation = async () => {
    if (!locationToDelete) return
    const target = locationToDelete
    setLoading(true)
    setDeleteLocationError(null)
    try {
      const res = await deleteLocation(target.id)
      if (res.success) {
        setRemovedLocationIds((prev) => (prev.includes(target.id) ? prev : [...prev, target.id]))
        setAddedOwnedLocationIds((prev) => prev.filter((id) => id !== target.id))
        setExtraLocations((prev) => prev.filter((l) => l.id !== target.id))
        setNewRouteStops((prev) => prev.filter((s) => s.location_id !== target.id))
        setEditingStops((prev) => prev.filter((s) => s.location_id !== target.id))
        setLocationToDelete(null)
        setDeleteLocationError(null)
        setResult({ success: true, message: res.message })
        router.refresh()
      } else {
        setDeleteLocationError(res.error || 'Failed to remove destination.')
      }
    } catch {
      setDeleteLocationError('Failed to remove destination. Please try again.')
    }
    setLoading(false)
  }

  const handleConfirmDeleteRoute = async () => {
    if (!routeToDelete) return
    setLoading(true)
    setResult(null)
    try {
      const res = await deleteRoute(routeToDelete.id)
      setResult(res)
      if (res.success) {
        if (editStopsRouteId === routeToDelete.id) {
          setEditStopsRouteId(null)
          setEditingStops([])
        }
        if (templateRouteId === routeToDelete.id) {
          setTemplateRouteId('')
          setTemplateStationTimes([])
        }
        if (singleSchedRouteId === routeToDelete.id) {
          setSingleSchedRouteId('')
          setStationTimes([])
        }
        setRouteToDelete(null)
        router.refresh()
      } else {
        setRouteToDelete(null)
      }
    } catch {
      setResult({ error: 'Failed to delete route.' })
      setRouteToDelete(null)
    }
    setLoading(false)
  }

  const handleSaveEditingStops = async () => {
    if (!editStopsRouteId) return
    setLoading(true)
    setResult(null)
    try {
      const res = await upsertRouteStops(editStopsRouteId, editingStops)
      setResult(res)
      if (res.success) {
        setEditStopsRouteId(null)
        setEditingStops([])
        router.refresh()
      }
    } catch {
      setResult({ error: 'Failed to save stops.' })
    }
    setLoading(false)
  }

  const handleSingleScheduleSubmit = async (formData: FormData) => {
    setLoading(true)
    setResult(null)
    try {
      const res = await upsertSchedule(formData)
      setResult(res)
      if (res.success) {
        setShowSingleScheduleForm(false)
        router.refresh()
      }
    } catch {
      setResult({ error: 'An unexpected error occurred.' })
    }
    setLoading(false)
  }

  const handleCreateTemplateSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (selectedDays.length === 0) {
      setResult({ error: 'Please select at least one day of the week.' })
      return
    }
    if (
      templateStationTimes.length < 2 ||
      !templateStationTimes[0].time ||
      !templateStationTimes[templateStationTimes.length - 1].time
    ) {
      setResult({ error: 'Please enter departure and arrival times for origin and destination. Intermediate stop times are optional.' })
      return
    }

    const originTime = templateStationTimes[0].time
    const destTime = templateStationTimes[templateStationTimes.length - 1].time
    const route = allRoutes.find((r) => r.id === templateRouteId)
    const derivedDuration =
      computeDurationMinutes(originTime, destTime) ?? route?.estimated_duration_mins ?? 120

    setLoading(true)
    setResult(null)
    try {
      const formData = new FormData()
      formData.set('vehicle_id', templateVehicleId)
      formData.set('route_id', templateRouteId)
      formData.set('departure_time', originTime)
      formData.set('estimated_duration_mins', String(derivedDuration))
      formData.set('base_fare', String(templateBaseFare))
      formData.set('total_seats', String(templateTotalSeats))
      formData.set('days_of_week', JSON.stringify(selectedDays))
      formData.set('station_times', JSON.stringify(templateStationTimes))
      if (templateDriverId) {
        formData.set('default_driver_id', templateDriverId)
      }

      const res = await createRecurringScheduleTemplate(formData)
      setResult(res)
      if (res.success) {
        setShowTemplateModal(false)
        setTemplateDriverId('')
        setTemplateStationTimes([])
        router.refresh()
      }
    } catch {
      setResult({ error: 'Failed to create template.' })
    }
    setLoading(false)
  }

  const handleAssignDriver = async (scheduleId: string, driverId: string | null) => {
    const sched = schedules.find(s => s.id === scheduleId)
    const prevScheduleDrivers = { ...scheduleDrivers }
    const prevTemplateDriver = sched?.template_id
      ? (templateDrivers[sched.template_id] !== undefined ? templateDrivers[sched.template_id] : templates.find(t => t.id === sched.template_id)?.default_driver_id || null)
      : null

    setScheduleDrivers(prev => {
      const next = { ...prev, [scheduleId]: driverId }
      if (sched?.template_id) {
        schedules.forEach(s => {
          if (s.template_id === sched.template_id) {
            next[s.id] = driverId
          }
        })
      }
      return next
    })

    if (sched?.template_id) {
      setTemplateDrivers(prev => ({ ...prev, [sched.template_id]: driverId }))
    }

    setLoading(true)
    setResult(null)
    try {
      const res = await assignDriverToSchedule(scheduleId, driverId)
      setResult(res)
      if (res.success) {
        router.refresh()
      } else {
        setScheduleDrivers(prevScheduleDrivers)
        if (sched?.template_id) {
          setTemplateDrivers(prev => ({ ...prev, [sched.template_id]: prevTemplateDriver }))
        }
      }
    } catch {
      setScheduleDrivers(prevScheduleDrivers)
      if (sched?.template_id) {
        setTemplateDrivers(prev => ({ ...prev, [sched.template_id]: prevTemplateDriver }))
      }
      setResult({ error: 'Failed to assign driver.' })
    }
    setLoading(false)
  }

  const handleAssignDriverToTemplate = async (templateId: string, driverId: string | null) => {
    const prevTemplateDriver = templateDrivers[templateId] !== undefined
      ? templateDrivers[templateId]
      : templates.find(t => t.id === templateId)?.default_driver_id || null
    const prevScheduleDrivers = { ...scheduleDrivers }

    setTemplateDrivers(prev => ({ ...prev, [templateId]: driverId }))
    setScheduleDrivers(prev => {
      const next = { ...prev }
      schedules.forEach(s => {
        if (s.template_id === templateId) {
          next[s.id] = driverId
        }
      })
      return next
    })

    setLoading(true)
    setResult(null)
    try {
      const res = await assignDriverToTemplate(templateId, driverId)
      setResult(res)
      if (res.success) {
        router.refresh()
      } else {
        setTemplateDrivers(prev => ({ ...prev, [templateId]: prevTemplateDriver }))
        setScheduleDrivers(prevScheduleDrivers)
      }
    } catch {
      setTemplateDrivers(prev => ({ ...prev, [templateId]: prevTemplateDriver }))
      setScheduleDrivers(prevScheduleDrivers)
      setResult({ error: 'Failed to assign driver to template.' })
    }
    setLoading(false)
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const openEditTemplateTimes = (t: any) => {
    const originName = t.routes?.origin?.name || 'Origin'
    const destName = t.routes?.destination?.name || 'Destination'
    const depHHMM = toIstHHMM(t.departure_time)
    const arrHHMM = addMinutesToHHMM(depHHMM, Number(t.estimated_duration_mins) || 60)

    const stations = Array.isArray(t.station_times) && t.station_times.length >= 2
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ? t.station_times.map((st: any, idx: number) => ({
          name: st.name || `Stop ${idx + 1}`,
          stop_order: typeof st.stop_order === 'number' ? st.stop_order : idx,
          time: toIstHHMM(st.time),
        }))
      : [
          { name: originName, stop_order: 0, time: depHHMM },
          { name: destName, stop_order: 1, time: arrHHMM },
        ]

    setEditTimesError(null)
    setEditTimesTarget({
      templateId: t.id,
      scheduleId: null,
      hasTemplateSeries: true,
      vehicleName: t.vehicles?.name || 'Bus',
      routeLabel: `${originName} → ${destName}`,
      stationTimes: stations,
      applyToSeries: true,
    })
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const openEditScheduleTimes = (s: any) => {
    const originName = s.routes?.origin?.name || 'Origin'
    const destName = s.routes?.destination?.name || 'Destination'
    const depHHMM = toIstHHMM(s.departure_time)
    const arrHHMM = toIstHHMM(s.arrival_time)

    const stations = Array.isArray(s.station_times) && s.station_times.length >= 2
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ? s.station_times.map((st: any, idx: number) => ({
          name: st.name || `Stop ${idx + 1}`,
          stop_order: typeof st.stop_order === 'number' ? st.stop_order : idx,
          time: toIstHHMM(st.time),
        }))
      : [
          { name: originName, stop_order: 0, time: depHHMM },
          { name: destName, stop_order: 1, time: arrHHMM },
        ]

    setEditTimesError(null)
    setEditTimesTarget({
      scheduleId: s.id,
      templateId: null,
      hasTemplateSeries: Boolean(s.template_id),
      vehicleName: s.vehicles?.name || 'Bus',
      routeLabel: `${originName} → ${destName}`,
      stationTimes: stations,
      applyToSeries: Boolean(s.template_id),
    })
  }

  const handleSaveEditTimes = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editTimesTarget) return
    setEditTimesError(null)

    const firstTime = editTimesTarget.stationTimes[0]?.time || ''
    const lastTime = editTimesTarget.stationTimes[editTimesTarget.stationTimes.length - 1]?.time || ''
    if (!/^\d{2}:\d{2}$/.test(firstTime) || !/^\d{2}:\d{2}$/.test(lastTime)) {
      setEditTimesError('Please enter valid times for origin and destination. Intermediate stop times are optional.')
      return
    }
    const hasInvalidIntermediate = editTimesTarget.stationTimes.some(
      (st, idx) =>
        idx > 0 &&
        idx < editTimesTarget.stationTimes.length - 1 &&
        st.time.trim() !== '' &&
        !/^\d{2}:\d{2}$/.test(st.time.trim())
    )
    if (hasInvalidIntermediate) {
      setEditTimesError('Intermediate stop times must be valid (HH:MM) or left blank.')
      return
    }

    setLoading(true)
    try {
      const res = await updateScheduleTimes({
        scheduleId: editTimesTarget.scheduleId,
        templateId: editTimesTarget.templateId,
        stationTimes: editTimesTarget.stationTimes,
        applyToSeries: editTimesTarget.applyToSeries,
      })
      if (res.success) {
        setEditTimesTarget(null)
        setEditTimesError(null)
        setResult({ success: true, message: res.message })
        router.refresh()
      } else {
        setEditTimesError(res.error || 'Failed to update schedule times.')
      }
    } catch {
      setEditTimesError('Failed to update schedule times. Please try again.')
    }
    setLoading(false)
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const openChangeBusModal = (s: any) => {
    const originName = s.routes?.origin?.name || 'Origin'
    const destName = s.routes?.destination?.name || 'Destination'
    const dateInfo = formatScheduleDateInfo(s.departure_time, resolvedTodayIst, tomorrowIstStr)
    const timeLabel = toIstHHMM(s.departure_time)
    const bookedSeats = Math.max(0, (s.total_seats || 0) - (s.available_seats || 0))
    const defaultReplacement = sortedVehicles.find(
      (v) => v.id !== s.vehicle_id && (v.capacity_seats || 0) >= bookedSeats
    )

    setChangeBusError(null)
    setChangeBusTarget({
      scheduleId: s.id,
      currentVehicleId: s.vehicle_id,
      currentVehicleName: s.vehicles?.name || 'Current Bus',
      currentVehicleReg: s.vehicles?.registration_number || null,
      routeLabel: `${originName} → ${destName}`,
      departureLabel: dateInfo ? `${dateInfo.dateLabel} · ${timeLabel} IST` : `${timeLabel} IST`,
      bookedSeats,
      newVehicleId: defaultReplacement?.id || '',
      reason: '',
    })
  }

  const handleSaveChangeBus = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!changeBusTarget) return
    if (!changeBusTarget.newVehicleId) {
      setChangeBusError('Please select a replacement bus from your fleet.')
      return
    }
    setLoading(true)
    setChangeBusError(null)
    try {
      const res = await changeScheduleBus({
        scheduleId: changeBusTarget.scheduleId,
        newVehicleId: changeBusTarget.newVehicleId,
        reason: changeBusTarget.reason.trim() || undefined,
      })
      if (res.success) {
        setChangeBusTarget(null)
        setChangeBusError(null)
        setResult({ success: true, message: res.message })
        router.refresh()
      } else {
        setChangeBusError(res.error || 'Failed to change bus for this schedule.')
      }
    } catch {
      setChangeBusError('Failed to change bus for this schedule. Please try again.')
    }
    setLoading(false)
  }

  const handleToggleTemplate = async (templateId: string, currentPaused: boolean) => {
    setLoading(true)
    setResult(null)
    try {
      const res = await toggleTemplateStatus(templateId, !currentPaused)
      setResult(res)
      if (res.success) {
        router.refresh()
      }
    } catch {
      setResult({ error: 'Failed to toggle template status.' })
    }
    setLoading(false)
  }

  const handleDeleteTemplate = async (templateId: string) => {
    if (!confirm('Are you sure you want to delete this recurring schedule template?')) {
      return
    }
    setLoading(true)
    setResult(null)
    try {
      const res = await deleteRecurringScheduleTemplate(templateId)
      setResult(res)
      if (res.success) {
        router.refresh()
      }
    } catch {
      setResult({ error: 'Failed to delete template.' })
    }
    setLoading(false)
  }

  const handlePauseScheduleConfirm = async () => {
    if (!selectedScheduleToPause) return

    const reason = selectedPauseReasonPreset === 'Other (Custom reason)'
      ? customPauseReasonText.trim()
      : (customPauseReasonText.trim() ? `${selectedPauseReasonPreset}: ${customPauseReasonText.trim()}` : selectedPauseReasonPreset)

    if (!reason) {
      setResult({ error: 'Please provide a reason for pausing the schedule.' })
      return
    }

    setLoading(true)
    setResult(null)
    try {
      const res = await pauseScheduleRun(
        selectedScheduleToPause.id,
        reason,
        broadcastAlertToHomepage,
        customAlertMessage.trim() || reason
      )
      setResult(res)
      if (res.success) {
        setSelectedScheduleToPause(null)
        setCustomPauseReasonText('')
        setCustomAlertMessage('')
        router.refresh()
      }
    } catch {
      setResult({ error: 'Failed to pause schedule.' })
    }
    setLoading(false)
  }

  const handleResumeSchedule = async (scheduleId: string) => {
    setLoading(true)
    setResult(null)
    try {
      const res = await resumeScheduleRun(scheduleId)
      setResult(res)
      if (res.success) {
        router.refresh()
      }
    } catch {
      setResult({ error: 'Failed to resume schedule run.' })
    }
    setLoading(false)
  }

  const handleTriggerRolling = async () => {
    setLoading(true)
    setResult(null)
    try {
      const res = await triggerRollingSchedules()
      setResult(res)
      if (res.success) {
        router.refresh()
      }
    } catch {
      setResult({ error: 'Failed to generate rolling schedules.' })
    }
    setLoading(false)
  }

  const handleDeleteSchedule = async (scheduleId: string, label?: string) => {
    const confirmMsg = label
      ? `Are you sure you want to delete the scheduled run for ${label}?`
      : 'Are you sure you want to delete this scheduled run?'
    if (!window.confirm(confirmMsg)) {
      return
    }
    setLoading(true)
    setResult(null)
    try {
      const res = await deleteScheduleRun(scheduleId)
      setResult(res)
      if (res.success) {
        router.refresh()
      }
    } catch {
      setResult({ error: 'Failed to delete schedule run.' })
    }
    setLoading(false)
  }

  const handleOpenDeleteAllModal = (mode: 'runs' | 'templates') => {
    setDeleteAllIncludeRelated(false)
    setDeleteAllModalMode(mode)
  }

  const handleConfirmDeleteAll = async () => {
    if (!deleteAllModalMode) return
    setLoading(true)
    setResult(null)
    try {
      const res =
        deleteAllModalMode === 'runs'
          ? await clearAllScheduledRuns(deleteAllIncludeRelated && templates.length > 0)
          : deleteAllIncludeRelated && schedules.length > 0
          ? await clearAllScheduledRuns(true)
          : await deleteAllRecurringTemplates()

      setResult(res)
      if (res.success) {
        setDeleteAllModalMode(null)
        setDeleteAllIncludeRelated(false)
        setSchedulePage(1)
        router.refresh()
      }
    } catch {
      setResult({
        error:
          deleteAllModalMode === 'runs'
            ? 'Failed to delete all scheduled runs.'
            : 'Failed to delete all recurring templates.',
      })
    }
    setLoading(false)
  }

  const handleSingleSchedRouteChange = (routeId: string) => {
    setSingleSchedRouteId(routeId)
    setStationTimes(buildStationTimesForRoute(routeId))
  }

  const toggleDay = (dayId: number) => {
    setSelectedDays(prev =>
      prev.includes(dayId) ? prev.filter(d => d !== dayId) : [...prev, dayId].sort((a, b) => a - b)
    )
  }

  return (
    <div className="space-y-8">
      {/* Feedback banner */}
      {result?.success && (
        <div className="p-4 bg-green-50 text-green-700 rounded-xl font-medium border border-green-200 flex items-center gap-2 shadow-sm animate-fadeIn">
          <span className="material-symbols-outlined">check_circle</span>
          {result.message || 'Operation completed successfully.'}
        </div>
      )}
      {result?.error && (
        <div className="p-4 bg-red-50 text-red-700 rounded-xl font-medium border border-red-200 flex items-center gap-2 shadow-sm animate-fadeIn">
          <span className="material-symbols-outlined">error</span>
          {result.error}
        </div>
      )}

      {/* Main Tab Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="bg-white rounded-2xl shadow-sm border border-[#bfc9c4]/20 p-1.5 inline-flex gap-1 overflow-x-auto max-w-full">
          {(['schedules', 'vehicles', 'routes'] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => { setActiveTab(tab); setResult(null) }}
              className={`px-6 py-2.5 rounded-xl text-sm font-bold capitalize transition-all whitespace-nowrap flex items-center gap-2 ${
                activeTab === tab ? 'bg-[#00342b] text-white shadow-md' : 'text-[#3f4945] hover:text-[#191c1d] hover:bg-[#f2f4f5]'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">
                {tab === 'schedules' ? 'calendar_month' : tab === 'vehicles' ? 'directions_bus' : 'route'}
              </span>
              {tab === 'schedules' ? `Schedules (${schedules.length})` : tab === 'vehicles' ? `Vehicles (${vehicles.length})` : `Routes (${allRoutes.length})`}
            </button>
          ))}
        </div>
      </div>

      {/* ========================================================================= */}
      {/* SCHEDULES TAB */}
      {/* ========================================================================= */}
      <section className={`space-y-6 ${activeTab === 'schedules' ? 'block' : 'hidden'}`}>
        {/* Schedule Sub-Navigation Bar */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-4 md:p-6 rounded-2xl border border-[#bfc9c4]/20 shadow-sm">
          <div className="inline-flex p-1 bg-[#f2f4f5] rounded-xl border border-[#bfc9c4]/20">
            <button
              onClick={() => setScheduleSubTab('runs')}
              className={`px-4 py-2 rounded-lg text-xs md:text-sm font-bold transition-all flex items-center gap-2 ${
                scheduleSubTab === 'runs'
                  ? 'bg-white text-[#00342b] shadow-sm'
                  : 'text-[#707975] hover:text-[#191c1d]'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">event_available</span>
              Scheduled Departures ({schedules.length})
            </button>
            <button
              onClick={() => setScheduleSubTab('templates')}
              className={`px-4 py-2 rounded-lg text-xs md:text-sm font-bold transition-all flex items-center gap-2 ${
                scheduleSubTab === 'templates'
                  ? 'bg-white text-[#00342b] shadow-sm'
                  : 'text-[#707975] hover:text-[#191c1d]'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">autorenew</span>
              Recurring Templates ({templates.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {scheduleSubTab === 'templates' ? (
              <>
                {templates.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleOpenDeleteAllModal('templates')}
                    disabled={loading}
                    className="bg-red-50 text-red-700 border border-red-200 px-4 py-2.5 rounded-xl font-bold hover:bg-red-100 hover:border-red-300 transition-all text-sm flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                    title="Delete all recurring schedule templates"
                  >
                    <span className="material-symbols-outlined text-[18px]">delete_sweep</span>
                    Delete All
                  </button>
                )}
                <button
                  onClick={openTemplateModal}
                  disabled={sortedVehicles.length === 0 || allRoutes.length === 0}
                  className="bg-gradient-to-r from-[#004d40] to-[#00affe] text-white px-5 py-2.5 rounded-xl font-bold hover:shadow-lg hover:scale-105 transition-all text-sm flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <span className="material-symbols-outlined text-[20px]">add_circle</span>
                  Add Recurring Template
                </button>
              </>
            ) : (
              <>
                {schedules.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleOpenDeleteAllModal('runs')}
                    disabled={loading}
                    className="bg-red-50 text-red-700 border border-red-200 px-4 py-2.5 rounded-xl font-bold hover:bg-red-100 hover:border-red-300 transition-all text-sm flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                    title="Delete all scheduled departures for your fleet"
                  >
                    <span className="material-symbols-outlined text-[18px]">delete_sweep</span>
                    Delete All
                  </button>
                )}
                <button
                  onClick={() => setShowSingleScheduleForm(!showSingleScheduleForm)}
                  disabled={vehicles.length === 0 || allRoutes.length === 0}
                  className="bg-gradient-to-r from-[#004d40] to-[#00affe] text-white px-5 py-2.5 rounded-xl font-bold hover:shadow-lg hover:scale-105 transition-all text-sm flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <span className="material-symbols-outlined text-[20px]">{showSingleScheduleForm ? 'close' : 'add'}</span>
                  {showSingleScheduleForm ? 'Cancel' : 'Add'}
                </button>
              </>
            )}
          </div>
        </div>

        {/* ========================================================================= */}
        {/* SUBTAB 1: RECURRING TEMPLATES VIEW */}
        {/* ========================================================================= */}
        {scheduleSubTab === 'templates' && (
          <div className="space-y-6">
            <div className="bg-gradient-to-r from-[#00342b]/5 to-[#00affe]/10 p-5 rounded-2xl border border-[#00342b]/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="font-bold text-[#00342b] text-base flex items-center gap-2">
                  <span className="material-symbols-outlined text-[#00affe]">schedule</span>
                  Automated Rolling Schedule Engine
                </h3>
                <p className="text-xs text-[#3f4945] mt-1">
                  Configured templates automatically materialize concrete bus runs nightly for a 14-day rolling horizon. Pausing a template stops future generation without deleting existing bookings.
                </p>
              </div>
              <button
                onClick={handleTriggerRolling}
                disabled={loading}
                className="bg-[#00342b] text-white px-4 py-2 rounded-xl text-xs font-bold hover:bg-[#065043] transition shrink-0 flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <span className={`material-symbols-outlined text-[16px] ${loading ? 'animate-spin' : ''}`}>
                  {loading ? 'progress_activity' : 'play_circle'}
                </span>
                {loading ? 'Processing...' : 'Materialize Runs Now'}
              </button>
            </div>

            {templates.length === 0 ? (
              <div className="text-center py-16 bg-white rounded-3xl border-2 border-dashed border-[#bfc9c4]/50 shadow-sm p-6">
                <span className="material-symbols-outlined text-[54px] text-[#707975] mb-3">autorenew</span>
                <h3 className="text-xl font-bold text-[#00342b]">No Recurring Templates Configured</h3>
                <p className="text-[#3f4945] text-sm mt-1 max-w-md mx-auto">
                  Say goodbye to manual daily entries! Create a recurring template to automatically schedule daily departures for the next 14 days.
                </p>
                <button
                  onClick={openTemplateModal}
                  disabled={sortedVehicles.length === 0 || allRoutes.length === 0}
                  className="mt-5 bg-[#00affe] text-white px-6 py-2.5 rounded-xl font-bold shadow-md hover:bg-[#009ae0] transition inline-flex items-center gap-2"
                >
                  <span className="material-symbols-outlined text-[20px]">add</span>
                  Create First Template
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {templates.map((t) => {
                  const originName = t.routes?.origin?.name || 'Origin'
                  const destName = t.routes?.destination?.name || 'Destination'
                  const isPaused = t.is_paused

                  return (
                    <div
                      key={t.id}
                      className={`glass-card p-6 rounded-2xl border transition-all duration-300 shadow-sm flex flex-col justify-between gap-5 ${
                        isPaused ? 'bg-amber-500/5 border-amber-500/20' : 'bg-white border-white/60'
                      }`}
                    >
                      <div className="space-y-4">
                        {/* Header info */}
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#006493] bg-[#cae6ff] px-2.5 py-0.5 rounded-full">
                              {t.vehicles?.name} {t.vehicles?.registration_number ? `(${t.vehicles.registration_number})` : ''}
                            </span>
                            <h4 className="text-lg font-bold text-[#00342b] mt-1.5">
                              {originName} <span className="text-[#00affe] mx-1">→</span> {destName}
                            </h4>
                          </div>
                          <span className={`px-3 py-1 text-xs font-bold uppercase tracking-wider rounded-full flex items-center gap-1 ${
                            isPaused ? 'bg-amber-100 text-amber-800 border border-amber-300' : 'bg-[#afefdd] text-[#00201a]'
                          }`}>
                            <span className="material-symbols-outlined text-[14px]">
                              {isPaused ? 'pause_circle' : 'check_circle'}
                            </span>
                            {isPaused ? 'Paused' : 'Active'}
                          </span>
                        </div>

                        {/* Timing and Fare metadata */}
                        <div className="grid grid-cols-3 gap-2 py-3 border-y border-[#bfc9c4]/20 text-center">
                          <div>
                            <div className="text-[10px] uppercase font-bold text-[#707975]">Departure</div>
                            <div className="text-base font-bold text-[#00342b]">
                              {t.departure_time ? t.departure_time.slice(0, 5) : '-'}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] uppercase font-bold text-[#707975]">Duration</div>
                            <div className="text-sm font-semibold text-[#191c1d]">
                              {t.estimated_duration_mins} min
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] uppercase font-bold text-[#707975]">Fare / Seats</div>
                            <div className="text-sm font-mono font-bold text-[#006493]">
                              ₹{t.base_fare} <span className="text-xs text-[#707975]">({t.total_seats}s)</span>
                            </div>
                          </div>
                        </div>

                        {/* Operating Days badges */}
                        <div>
                          <div className="text-xs font-bold text-[#3f4945] mb-2">Operating Days:</div>
                          <div className="flex flex-wrap gap-1.5">
                            {DAYS_MAP.map((d) => {
                              const active = t.days_of_week?.includes(d.id)
                              return (
                                <span
                                  key={d.id}
                                  className={`px-2.5 py-1 text-xs font-bold rounded-lg transition-colors ${
                                    active
                                      ? 'bg-[#00342b] text-white shadow-xs'
                                      : 'bg-gray-100 text-gray-300'
                                  }`}
                                >
                                  {d.label}
                                </span>
                              )
                            })}
                          </div>
                        </div>

                        {/* Station Arrival Times (if configured) */}
                        {Array.isArray(t.station_times) && t.station_times.length > 0 && (
                          <div className="bg-[#f8fafb] rounded-xl border border-[#bfc9c4]/25 divide-y divide-[#bfc9c4]/15 overflow-hidden">
                            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                            {t.station_times.map((st: any, idx: number) => {
                              const isFirst = idx === 0
                              const isLast = idx === t.station_times.length - 1
                              return (
                                <div key={idx} className="flex items-center gap-2 px-3 py-2 text-xs">
                                  <span
                                    className={`material-symbols-outlined text-[14px] shrink-0 ${
                                      isFirst
                                        ? 'text-[#00342b]'
                                        : isLast
                                        ? 'text-[#00affe]'
                                        : 'text-[#9aa5a0]'
                                    }`}
                                  >
                                    {isFirst
                                      ? 'trip_origin'
                                      : isLast
                                      ? 'location_on'
                                      : 'radio_button_unchecked'}
                                  </span>
                                  <span
                                    className={`flex-1 truncate ${
                                      isFirst || isLast
                                        ? 'font-bold text-[#191c1d]'
                                        : 'font-semibold text-[#3f4945]'
                                    }`}
                                  >
                                    {st.name}
                                  </span>
                                  <span className="font-mono text-[11px] font-bold text-[#006493] bg-[#cae6ff]/60 px-2 py-0.5 rounded-full shrink-0">
                                    {st.time}
                                  </span>
                                </div>
                              )
                            })}
                          </div>
                        )}

                        {/* Assigned Driver Badge & Selector */}
                        <div className="flex flex-wrap items-center justify-between text-xs py-2 px-3 bg-[#f8fafb] rounded-xl border border-[#bfc9c4]/20 gap-2">
                          <span className="text-[#707975] font-medium flex items-center gap-1.5 shrink-0">
                            <span className="material-symbols-outlined text-[16px] text-[#00342b]">badge</span>
                            Driver:
                          </span>
                          <div className="flex items-center gap-2 min-w-0">
                            {(() => {
                              const assignedDriverId = templateDrivers[t.id] !== undefined ? templateDrivers[t.id] : t.default_driver_id
                              const assignedDriverObj = activeDrivers.find(d => d.id === assignedDriverId)
                              const driverName = assignedDriverObj?.name || (t.default_driver_id === assignedDriverId ? t.default_driver?.name : null)
                              const isDriverSuspended = assignedDriverObj?.verification_status === 'suspended'
                              const isDriverKnown = !assignedDriverId || activeDrivers.some(d => d.id === assignedDriverId)

                              return (
                                <>
                                  {isDriverSuspended && (
                                    <span className="font-bold flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-100 text-red-800 text-[11px] shrink-0">
                                      <span className="material-symbols-outlined text-[13px]">warning</span>
                                      Suspended
                                    </span>
                                  )}
                                  <select
                                    value={assignedDriverId || ''}
                                    onChange={(e) => handleAssignDriverToTemplate(t.id, e.target.value || null)}
                                    disabled={loading}
                                    className={`text-[11px] rounded-lg px-2 py-1 font-semibold outline-none focus:ring-1 focus:ring-[#00affe] w-[125px] max-w-[125px] truncate cursor-pointer border transition ${
                                      isDriverSuspended
                                        ? 'bg-red-50 text-red-800 border-red-300'
                                        : assignedDriverId
                                        ? 'bg-[#afefdd]/50 text-[#00342b] border-[#004d40]/20'
                                        : 'bg-white text-[#3f4945] border-[#bfc9c4]/60'
                                    }`}
                                    title={driverName ? `Assigned: ${driverName}` : 'Change default driver for this template'}
                                  >
                                    <option value="">Unassigned</option>
                                    {!isDriverKnown && (
                                      <option value={assignedDriverId!} disabled>
                                        {driverName || 'Previous Driver'} (Inactive)
                                      </option>
                                    )}
                                    {activeDrivers.map(d => {
                                      const isSuspended = d.verification_status === 'suspended'
                                      return (
                                        <option key={d.id} value={d.id} disabled={isSuspended}>
                                          {d.name}{isSuspended ? ' (Suspended)' : ''}
                                        </option>
                                      )
                                    })}
                                  </select>
                                </>
                              )
                            })()}
                          </div>
                        </div>

                        {/* Pause reason display */}
                        {isPaused && t.pause_reason && (
                          <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 flex items-start gap-2">
                            <span className="material-symbols-outlined text-[16px] text-amber-700 shrink-0 mt-0.5">info</span>
                            <div>
                              <strong className="font-bold">Pause Reason:</strong> {t.pause_reason}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Card actions */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#bfc9c4]/20">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openEditTemplateTimes(t)}
                            disabled={loading}
                            className="px-3.5 py-2 rounded-xl text-xs font-bold bg-[#e6f5ff] text-[#006493] hover:bg-[#d1ecff] border border-[#00affe]/30 transition-all flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed"
                            title="Edit station times and update all already scheduled runs"
                          >
                            <span className="material-symbols-outlined text-[16px]">schedule</span>
                            Edit Times
                          </button>

                          <button
                            onClick={() => handleToggleTemplate(t.id, isPaused)}
                            disabled={loading}
                            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed ${
                              isPaused
                                ? 'bg-[#00affe] text-white hover:bg-[#009ae0] shadow-sm'
                                : 'bg-amber-100 text-amber-900 hover:bg-amber-200'
                            }`}
                          >
                            <span className={`material-symbols-outlined text-[16px] ${loading ? 'animate-spin' : ''}`}>
                              {loading ? 'progress_activity' : isPaused ? 'play_arrow' : 'pause'}
                            </span>
                            {loading ? 'Processing...' : isPaused ? 'Resume Template' : 'Pause Template'}
                          </button>
                        </div>

                        <button
                          onClick={() => handleDeleteTemplate(t.id)}
                          disabled={loading}
                          className="text-red-600 hover:text-red-800 p-2 rounded-lg hover:bg-red-50 transition text-xs font-bold flex items-center gap-1 disabled:opacity-60 disabled:cursor-not-allowed"
                        >
                          <span className={`material-symbols-outlined text-[18px] ${loading ? 'animate-spin' : ''}`}>
                            {loading ? 'progress_activity' : 'delete'}
                          </span>
                          {loading ? 'Deleting...' : 'Delete'}
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {/* ========================================================================= */}
        {/* SUBTAB 2: DAILY RUN INSTANCES TABLE */}
        {/* ========================================================================= */}
        {scheduleSubTab === 'runs' && (
          <div className="space-y-6">
            {/* Single Schedule Form (Legacy manual add) */}
            {showSingleScheduleForm && sortedVehicles.length > 0 && allRoutes.length > 0 && (
              <form
                action={(formData) => {
                  formData.set('station_times', JSON.stringify(stationTimes))
                  return handleSingleScheduleSubmit(formData)
                }}
                className="p-8 bg-white rounded-2xl border border-[#00342b]/20 space-y-6 shadow-lg shadow-[#00342b]/5"
              >
                <h3 className="font-bold text-lg text-[#00342b]">New Daily Departure Run</h3>

                {/* Vehicle + Route selects */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div>
                    <label className="block text-sm font-semibold text-[#3f4945] mb-2">Vehicle *</label>
                    <select
                      name="vehicle_id"
                      required
                      className="w-full border border-[#bfc9c4] bg-[#f8fafb] rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-[#00affe]/50 focus:border-[#00affe] transition-all text-[#191c1d]"
                    >
                      <option value="">Select Vehicle</option>
                      {sortedVehicles.map(v => (
                        <option key={v.id} value={v.id}>{v.name} ({v.capacity_seats} seats)</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-[#3f4945] mb-2">Route *</label>
                    <select
                      name="route_id"
                      required
                      value={singleSchedRouteId}
                      onChange={e => handleSingleSchedRouteChange(e.target.value)}
                      className="w-full border border-[#bfc9c4] bg-[#f8fafb] rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-[#00affe]/50 focus:border-[#00affe] transition-all text-[#191c1d]"
                    >
                      <option value="">Select Route</option>
                      {allRoutes.map(r => (
                        <option key={r.id} value={r.id}>{r.origin?.name} → {r.destination?.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-[#3f4945] mb-2">Total Seats *</label>
                    <input
                      name="total_seats"
                      type="number"
                      required
                      min={1}
                      max={100}
                      placeholder="40"
                      className="w-full border border-[#bfc9c4] bg-[#f8fafb] rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-[#00affe]/50 focus:border-[#00affe] transition-all text-[#191c1d]"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-[#3f4945] mb-2">Assigned Driver</label>
                    <select
                      name="driver_id"
                      className="w-full border border-[#bfc9c4] bg-[#f8fafb] rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-[#00affe]/50 focus:border-[#00affe] transition-all text-[#191c1d]"
                    >
                      <option value="">Unassigned</option>
                      {activeDrivers.map(d => {
                        const isSuspended = d.verification_status === 'suspended'
                        return (
                          <option key={d.id} value={d.id} disabled={isSuspended}>
                            {d.name}{d.phone_number ? ` (${d.phone_number})` : ''}{isSuspended ? ' (Suspended)' : d.verification_status === 'verified' ? ' • Verified' : ''}
                          </option>
                        )
                      })}
                    </select>
                  </div>
                </div>

                {/* Per-station time inputs — shown after a route is selected */}
                {stationTimes.length > 0 && (
                  <div className="space-y-3">
                    <div className="flex items-center gap-2">
                      <span className="material-symbols-outlined text-[#00affe] text-[20px]">schedule</span>
                      <p className="text-sm font-bold text-[#00342b]">Station Arrival Times</p>
                    </div>
                    <div className="bg-[#f8fafb] rounded-2xl border border-[#bfc9c4]/30 divide-y divide-[#bfc9c4]/20 overflow-hidden">
                      {stationTimes.map((st, idx) => {
                        const isOrigin = idx === 0
                        const isDest = idx === stationTimes.length - 1
                        return (
                          <div key={idx} className="flex items-center gap-4 px-5 py-3.5">
                            {/* Station icon */}
                            <span className={`material-symbols-outlined text-[18px] shrink-0 ${isOrigin ? 'text-[#00342b]' : isDest ? 'text-[#00affe]' : 'text-[#707975]'}`}>
                              {isOrigin ? 'trip_origin' : isDest ? 'location_on' : 'radio_button_unchecked'}
                            </span>
                            {/* Station name */}
                            <span className={`flex-1 text-sm font-semibold ${isOrigin || isDest ? 'text-[#191c1d]' : 'text-[#3f4945]'}`}>
                              {st.name}
                              {isOrigin && <span className="ml-2 text-[10px] font-bold uppercase tracking-wider text-[#00342b] bg-[#afefdd] px-2 py-0.5 rounded-full">Origin</span>}
                              {isDest && <span className="ml-2 text-[10px] font-bold uppercase tracking-wider text-[#006493] bg-[#cae6ff] px-2 py-0.5 rounded-full">Destination</span>}
                              {!isOrigin && !isDest && <span className="ml-2 text-[10px] font-semibold text-[#707975]">(Optional)</span>}
                            </span>
                            {/* Time input */}
                            <div className="flex items-center gap-1.5 shrink-0">
                              <input
                                type="time"
                                required={isOrigin || isDest}
                                value={st.time}
                                onChange={e => setStationTimes(prev => prev.map((s, i) =>
                                  i === idx ? { ...s, time: e.target.value } : s
                                ))}
                                className="border border-[#bfc9c4] bg-white rounded-xl px-3 py-2 text-sm font-mono font-bold text-[#191c1d] outline-none focus:ring-2 focus:ring-[#00affe]/50 focus:border-[#00affe] transition-all w-36"
                              />
                              {!isOrigin && !isDest && st.time && (
                                <button
                                  type="button"
                                  onClick={() => setStationTimes(prev => prev.map((s, i) =>
                                    i === idx ? { ...s, time: '' } : s
                                  ))}
                                  title="Clear time (hide stop in between)"
                                  aria-label={`Clear time for ${st.name}`}
                                  className="p-1.5 rounded-lg text-[#707975] hover:text-red-600 hover:bg-red-50 transition"
                                >
                                  <span className="material-symbols-outlined text-[16px]">close</span>
                                </button>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}

                {!singleSchedRouteId && (
                  <p className="text-sm text-[#707975] flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-[16px]">info</span>
                    Select a route above to set arrival times for each station.
                  </p>
                )}

                <div className="flex justify-end pt-4 border-t border-[#bfc9c4]/30">
                  <button
                    type="submit"
                    disabled={loading || !singleSchedRouteId || stationTimes.some(s => !s.time)}
                    className="bg-[#00342b] text-white px-8 py-3 rounded-xl font-bold hover:bg-[#065043] transition-colors disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                  >
                    {loading ? (
                      <>
                        <span className="material-symbols-outlined animate-spin text-[18px]">progress_activity</span>
                        Processing...
                      </>
                    ) : (
                      'Create Departure'
                    )}
                  </button>
                </div>
              </form>
            )}

            {schedules.length === 0 ? (
              <div className="text-center py-16 bg-white rounded-3xl border-2 border-dashed border-[#bfc9c4]/50 shadow-sm p-6">
                <span className="material-symbols-outlined text-[54px] text-[#707975] mb-3">event_busy</span>
                <h3 className="text-xl font-bold text-[#00342b]">No Departures Materialized</h3>
                <p className="text-[#3f4945] text-sm mt-1 max-w-md mx-auto">
                  There are no scheduled runs in the database. You can generate them from a recurring template or add a single run manually.
                </p>
                <div className="mt-5 flex justify-center gap-3">
                  <button
                    onClick={() => setScheduleSubTab('templates')}
                    className="bg-[#00342b] text-white px-6 py-2.5 rounded-xl font-bold shadow-md hover:bg-[#065043] transition"
                  >
                    Go to Recurring Templates
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Date Filter Bar */}
                <div className="bg-white rounded-2xl border border-[#bfc9c4]/20 px-4 py-3 shadow-sm flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-[#3f4945]">
                      Filter Date:
                    </span>
                    <button
                      type="button"
                      onClick={() => { setScheduleDateFilter(''); setSchedulePage(1) }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                        !scheduleDateFilter
                          ? 'bg-[#00342b] text-white border-[#00342b]'
                          : 'bg-white text-[#3f4945] border-[#bfc9c4]/60 hover:bg-gray-50'
                      }`}
                    >
                      All Dates
                    </button>
                    <button
                      type="button"
                      onClick={() => { setScheduleDateFilter(resolvedTodayIst); setSchedulePage(1) }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                        scheduleDateFilter === resolvedTodayIst
                          ? 'bg-[#00342b] text-white border-[#00342b]'
                          : 'bg-white text-[#3f4945] border-[#bfc9c4]/60 hover:bg-gray-50'
                      }`}
                    >
                      Today
                    </button>
                    <button
                      type="button"
                      onClick={() => { setScheduleDateFilter(tomorrowIstStr); setSchedulePage(1) }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                        scheduleDateFilter === tomorrowIstStr
                          ? 'bg-[#00342b] text-white border-[#00342b]'
                          : 'bg-white text-[#3f4945] border-[#bfc9c4]/60 hover:bg-gray-50'
                      }`}
                    >
                      Tomorrow
                    </button>
                    <input
                      type="date"
                      aria-label="Filter departures by scheduled date"
                      value={scheduleDateFilter}
                      onChange={(e) => { setScheduleDateFilter(e.target.value); setSchedulePage(1) }}
                      className="rounded-xl border border-[#bfc9c4] bg-[#f8fafb] px-3 py-1.5 text-xs font-semibold text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]/50 focus:border-[#00affe]"
                    />
                    {scheduleDateFilter && (
                      <button
                        type="button"
                        onClick={() => { setScheduleDateFilter(''); setSchedulePage(1) }}
                        className="text-xs font-semibold text-[#006493] hover:underline px-1.5"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <span className="text-xs font-bold text-[#00342b] bg-[#e2f1ec] px-2.5 py-1 rounded-full">
                    {filteredSchedules.length} departure{filteredSchedules.length === 1 ? '' : 's'}
                  </span>
                </div>

                {filteredSchedules.length === 0 ? (
                  <div className="text-center py-12 bg-white rounded-2xl border border-dashed border-[#bfc9c4]/60 shadow-sm p-6">
                    <span className="material-symbols-outlined text-[42px] text-[#707975] mb-2">event_busy</span>
                    <h3 className="text-base font-bold text-[#00342b]">
                      No departures scheduled for {scheduleDateFilter}
                    </h3>
                    <button
                      type="button"
                      onClick={() => { setScheduleDateFilter(''); setSchedulePage(1) }}
                      className="mt-4 bg-[#00342b] text-white px-5 py-2 rounded-xl text-xs font-bold hover:bg-[#065043] transition"
                    >
                      Show All Dates
                    </button>
                  </div>
                ) : (
              <div className="glass-card rounded-2xl border border-white/40 overflow-hidden shadow-xl shadow-[#00342b]/5">
                <div className="overflow-x-auto glass-scroll">
                  <table className="w-full text-left border-collapse block lg:table">
                    <thead className="hidden lg:table-header-group">
                      <tr className="bg-[#00342b]/5 border-b border-[#bfc9c4]/30">
                        <th className="px-3 xl:px-4 py-3.5 text-xs xl:text-sm text-[#00342b] font-bold">Vehicle</th>
                        <th className="px-3 xl:px-4 py-3.5 text-xs xl:text-sm text-[#00342b] font-bold">Route & Station Times</th>
                        <th className="px-3 xl:px-4 py-3.5 text-xs xl:text-sm text-[#00342b] font-bold">Scheduled Date</th>
                        <th className="px-3 xl:px-4 py-3.5 text-xs xl:text-sm text-[#00342b] font-bold text-center">Driver</th>
                        <th className="px-3 xl:px-4 py-3.5 text-xs xl:text-sm text-[#00342b] font-bold text-center">Seats</th>
                        <th className="px-3 xl:px-4 py-3.5 text-xs xl:text-sm text-[#00342b] font-bold text-center">Status</th>
                        <th className="px-3 xl:px-4 py-3.5 text-xs xl:text-sm text-[#00342b] font-bold text-center">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#bfc9c4]/20 block lg:table-row-group">
                      {paginatedSchedules.map((s) => {
                        const originName = s.routes?.origin?.name || 'Unknown'
                        const destName = s.routes?.destination?.name || 'Unknown'
                        const isPaused = s.status === 'paused'
                        const isScheduled = s.status === 'scheduled'
                        const isInTransit = s.status === 'in_transit'
                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        const stTimes: any[] = Array.isArray(s.station_times) ? s.station_times : []

                        return (
                          <tr
                            key={s.id}
                            className={`hover:bg-[#00342b]/5 transition-colors group block lg:table-row rounded-2xl lg:rounded-none border border-white/60 lg:border-none p-4 mb-4 lg:mb-0 shadow-sm lg:shadow-none ${
                              isPaused ? 'bg-amber-500/5' : 'bg-white/40 lg:bg-transparent'
                            }`}
                          >
                            {/* Vehicle */}
                            <td className="px-0 lg:px-3 xl:px-4 py-2 lg:py-3.5 block lg:table-cell border-b border-[#bfc9c4]/20 lg:border-none">
                              <div className="lg:hidden text-[10px] font-bold text-[#3f4945] uppercase tracking-wider mb-1">Vehicle</div>
                              <div className="flex items-center gap-2">
                                <span className="material-symbols-outlined text-[#00affe] text-[18px] shrink-0">directions_bus</span>
                                <div className="min-w-0">
                                  <div className="font-bold text-sm text-[#191c1d]">{s.vehicles?.name || 'Unknown'}</div>
                                  {s.template_id && (
                                    <span className="text-[10px] font-semibold text-[#006493] flex items-center gap-0.5">
                                      <span className="material-symbols-outlined text-[12px]">autorenew</span>
                                      Recurring
                                    </span>
                                  )}
                                </div>
                              </div>
                            </td>

                            {/* Route & Station Times */}
                            <td className="px-0 lg:px-3 xl:px-4 py-3 lg:py-3.5 block lg:table-cell border-b border-[#bfc9c4]/20 lg:border-none">
                              <div className="lg:hidden text-[10px] font-bold text-[#3f4945] uppercase tracking-wider mb-1">Route & Station Times</div>
                              {stTimes.length > 0 ? (
                                <div className="flex flex-col gap-1">
                                  {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                                  {stTimes.map((st: any, idx: number) => {
                                    const isFirst = idx === 0
                                    const isLast = idx === stTimes.length - 1
                                    return (
                                      <div key={idx} className="flex items-center gap-1.5">
                                        <span className={`material-symbols-outlined text-[13px] shrink-0 ${isFirst ? 'text-[#00342b]' : isLast ? 'text-[#00affe]' : 'text-[#bfc9c4]'}`}>
                                          {isFirst ? 'trip_origin' : isLast ? 'location_on' : 'radio_button_unchecked'}
                                        </span>
                                        <span className={`text-xs font-semibold ${isFirst || isLast ? 'text-[#191c1d]' : 'text-[#3f4945]'}`}>
                                          {st.name}
                                        </span>
                                        {st.time && String(st.time).trim() !== '' ? (
                                          <span className="ml-auto font-mono text-[11px] font-bold text-[#006493] bg-[#cae6ff]/60 px-1.5 py-0.5 rounded-full shrink-0">
                                            {st.time}
                                          </span>
                                        ) : (
                                          <span className="ml-auto text-[10px] font-medium text-[#707975] shrink-0">
                                            No time
                                          </span>
                                        )}
                                      </div>
                                    )
                                  })}
                                </div>
                              ) : (
                                <div className="flex flex-col">
                                  <span className="text-sm font-semibold text-[#191c1d]">{originName} → {destName}</span>
                                </div>
                              )}
                            </td>

                            {/* Scheduled Date */}
                            <td className="px-0 lg:px-3 xl:px-4 py-2 lg:py-3.5 block lg:table-cell border-b border-[#bfc9c4]/20 lg:border-none">
                              <div className="lg:hidden text-[10px] font-bold text-[#3f4945] uppercase tracking-wider mb-1">Scheduled Date</div>
                              {(() => {
                                const dateInfo = formatScheduleDateInfo(s.departure_time, resolvedTodayIst, tomorrowIstStr)
                                if (!dateInfo) {
                                  return <span className="text-xs text-[#707975] font-medium">—</span>
                                }

                                const badgeClass =
                                  dateInfo.relativeLabel === 'Today'
                                    ? 'text-[#00342b] bg-[#afefdd] border border-[#004d40]/15'
                                    : dateInfo.relativeLabel === 'Tomorrow'
                                    ? 'text-[#006493] bg-[#cae6ff] border border-[#006493]/15'
                                    : dateInfo.relativeLabel === 'Past'
                                    ? 'text-[#707975] bg-[#e1e3e4]'
                                    : 'text-[#191c1d] bg-[#f2f4f5] border border-[#bfc9c4]/40'

                                return (
                                  <div className="flex flex-col items-start gap-0.5">
                                    <span className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${badgeClass}`}>
                                      <span className="material-symbols-outlined text-[13px]">calendar_today</span>
                                      {dateInfo.dateLabel}
                                    </span>
                                    <span className={`text-[10px] font-semibold pl-1 whitespace-nowrap ${
                                      dateInfo.relativeLabel === 'Today'
                                        ? 'text-[#004d40]'
                                        : dateInfo.relativeLabel === 'Tomorrow'
                                        ? 'text-[#006493]'
                                        : 'text-[#707975]'
                                    }`}>
                                      {dateInfo.relativeLabel ? `${dateInfo.relativeLabel} · ${dateInfo.weekdayLabel}` : dateInfo.weekdayLabel}
                                    </span>
                                  </div>
                                )
                              })()}
                            </td>

                            {/* Driver */}
                            <td className="px-0 lg:px-2 xl:px-3 py-3 lg:py-3.5 text-left lg:text-center block lg:table-cell border-b border-[#bfc9c4]/20 lg:border-none">
                              <div className="lg:hidden text-[10px] font-bold text-[#3f4945] uppercase tracking-wider mb-1">Driver</div>
                              {(() => {
                                const assignedDriverId = scheduleDrivers[s.id] !== undefined ? scheduleDrivers[s.id] : s.driver_id
                                const assignedDriverObj = activeDrivers.find(d => d.id === assignedDriverId)
                                const driverName = assignedDriverObj?.name || (s.driver_id === assignedDriverId ? s.driver?.name : null)
                                const isDriverSuspended = assignedDriverObj?.verification_status === 'suspended'
                                const isDriverKnown = !assignedDriverId || activeDrivers.some(d => d.id === assignedDriverId)

                                return (
                                  <div className="flex flex-col items-start lg:items-center gap-1">
                                    <select
                                      value={assignedDriverId || ''}
                                      onChange={(e) => handleAssignDriver(s.id, e.target.value || null)}
                                      disabled={loading}
                                      className={`text-[11px] rounded-lg px-2 py-1 font-semibold outline-none focus:ring-1 focus:ring-[#00affe] w-[112px] max-w-[112px] truncate cursor-pointer border transition ${
                                        isDriverSuspended
                                          ? 'bg-red-50 text-red-800 border-red-300'
                                          : assignedDriverId
                                          ? 'bg-[#afefdd]/50 text-[#00342b] border-[#004d40]/20'
                                          : 'bg-white text-[#707975] border-[#bfc9c4]/60'
                                      }`}
                                      title={driverName ? `Driver: ${driverName}${isDriverSuspended ? ' (Suspended)' : ''}` : 'Assign driver'}
                                    >
                                      <option value="">Unassigned</option>
                                      {!isDriverKnown && (
                                        <option value={assignedDriverId!} disabled>
                                          {driverName || 'Previous'} (Inactive)
                                        </option>
                                      )}
                                      {activeDrivers.map(d => {
                                        const isSuspended = d.verification_status === 'suspended'
                                        return (
                                          <option key={d.id} value={d.id} disabled={isSuspended}>
                                            {d.name}{isSuspended ? ' (Suspended)' : ''}
                                          </option>
                                        )
                                      })}
                                    </select>
                                    {isDriverSuspended && (
                                      <span className="text-[10px] font-bold text-red-700">Suspended</span>
                                    )}
                                  </div>
                                )
                              })()}
                            </td>

                            <td className="px-0 lg:px-2 xl:px-3 py-3 lg:py-3.5 text-left lg:text-center block lg:table-cell border-b border-[#bfc9c4]/20 lg:border-none">
                              <div className="lg:hidden text-[10px] font-bold text-[#3f4945] uppercase tracking-wider mb-1">Seats</div>
                              <span className="inline-flex items-center gap-1 font-bold text-[#006493] bg-[#cae6ff] px-2 py-0.5 rounded-full text-xs whitespace-nowrap">
                                {s.available_seats}/{s.total_seats}
                              </span>
                            </td>

                            {/* Status */}
                            <td className="px-0 lg:px-2 xl:px-3 py-3 lg:py-3.5 text-left lg:text-center block lg:table-cell border-b border-[#bfc9c4]/20 lg:border-none">
                              <div className="lg:hidden text-[10px] font-bold text-[#3f4945] uppercase tracking-wider mb-1">Status</div>
                              <div className="flex flex-col items-start lg:items-center gap-1">
                                <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide rounded-full whitespace-nowrap ${
                                  isScheduled ? 'bg-[#afefdd] text-[#00201a]' :
                                  isPaused ? 'bg-amber-100 text-amber-800 border border-amber-300 shadow-xs' :
                                  isInTransit ? 'bg-blue-100 text-blue-800 animate-pulse' :
                                  s.status === 'completed' ? 'bg-[#cae6ff] text-[#001e30]' :
                                  s.status === 'cancelled' ? 'bg-red-100 text-red-700' :
                                  'bg-[#e1e3e4] text-[#3f4945]'
                                }`}>
                                  {isPaused && <span className="material-symbols-outlined text-[13px]">warning</span>}
                                  {isInTransit && <span className="material-symbols-outlined text-[13px]">sensors</span>}
                                  {s.status}
                                </span>
                                {isPaused && s.pause_reason && (
                                  <span className="text-[11px] text-amber-900 font-medium max-w-[130px] truncate" title={s.pause_reason}>
                                    {s.pause_reason}
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* Operational Actions */}
                            <td className="px-0 lg:px-2 xl:px-3 py-3 lg:py-3.5 text-left lg:text-center block lg:table-cell">
                              <div className="lg:hidden text-[10px] font-bold text-[#3f4945] uppercase tracking-wider mb-1">Actions</div>
                              <div className="flex items-center justify-start lg:justify-center gap-1.5">
                                {(isScheduled || isPaused) && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => openEditScheduleTimes(s)}
                                      disabled={loading}
                                      className="px-2 py-1.5 rounded-lg text-[11px] font-bold bg-[#e6f5ff] text-[#006493] hover:bg-[#d1ecff] border border-[#00affe]/30 transition flex items-center gap-1 whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
                                      title="Edit departure & station times"
                                    >
                                      <span className="material-symbols-outlined text-[15px]">schedule</span>
                                      Time
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openChangeBusModal(s)}
                                      disabled={loading}
                                      className="px-2 py-1.5 rounded-lg text-[11px] font-bold bg-[#e2f1ec] text-[#00342b] hover:bg-[#cde7de] border border-[#004d40]/25 transition flex items-center gap-1 whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
                                      title="Change bus for this schedule and notify booked passengers"
                                    >
                                      <span className="material-symbols-outlined text-[15px]">swap_horiz</span>
                                      Bus
                                    </button>
                                  </>
                                )}

                                {isScheduled && (
                                  <button
                                    onClick={() => setSelectedScheduleToPause(s)}
                                    className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-amber-500/10 text-amber-900 hover:bg-amber-500/20 border border-amber-500/30 transition flex items-center gap-1 whitespace-nowrap"
                                    title="Pause this scheduled run with public announcement"
                                  >
                                    <span className="material-symbols-outlined text-[15px]">pause</span>
                                    Pause
                                  </button>
                                )}

                                {isPaused && (
                                  <button
                                    onClick={() => handleResumeSchedule(s.id)}
                                    disabled={loading}
                                    className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-green-100 text-green-800 hover:bg-green-200 border border-green-300 transition flex items-center gap-1 shadow-xs whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
                                    title="Resume this departure and clear alerts"
                                  >
                                    <span className={`material-symbols-outlined text-[15px] ${loading ? 'animate-spin' : ''}`}>
                                      {loading ? 'progress_activity' : 'play_arrow'}
                                    </span>
                                    {loading ? 'Processing...' : 'Resume'}
                                  </button>
                                )}

                                {isInTransit && (
                                  <Link
                                    href={`/bookings/track/${s.id}`}
                                    className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-[#00affe] text-white hover:bg-[#009ae0] transition flex items-center gap-1 shadow-sm whitespace-nowrap"
                                  >
                                    <span className="material-symbols-outlined text-[15px]">navigation</span>
                                    Track
                                  </Link>
                                )}

                                {(isScheduled || isPaused) && (
                                  <button
                                    onClick={() => {
                                      const dateInfo = formatScheduleDateInfo(s.departure_time, resolvedTodayIst, tomorrowIstStr)
                                      const busLabel = s.vehicles?.name || 'Bus'
                                      const confirmLabel = dateInfo ? `${busLabel} on ${dateInfo.dateLabel}` : busLabel
                                      handleDeleteSchedule(s.id, confirmLabel)
                                    }}
                                    disabled={loading}
                                    className="p-1.5 rounded-lg text-xs font-bold text-red-600 hover:bg-red-50 hover:text-red-700 border border-red-200 transition flex items-center gap-1 shrink-0 disabled:opacity-60 disabled:cursor-not-allowed"
                                    title="Delete/Clear this single scheduled departure"
                                  >
                                    <span className={`material-symbols-outlined text-[15px] ${loading ? 'animate-spin' : ''}`}>
                                      {loading ? 'progress_activity' : 'delete'}
                                    </span>
                                  </button>
                                )}

                                {!isScheduled && !isPaused && !isInTransit && (
                                  <span className="text-xs text-[#707975] font-medium">—</span>
                                )}
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>

                {totalSchedulePages > 1 && (
                  <div className="flex justify-between items-center px-6 py-4 bg-[#f8fafb] border-t border-[#bfc9c4]/30">
                    <span className="text-sm text-[#3f4945] font-medium">
                      Showing {(currentSchedulePage - 1) * schedulesPerPage + 1} to {Math.min(currentSchedulePage * schedulesPerPage, filteredSchedules.length)} of {filteredSchedules.length} departures
                    </span>
                    <div className="flex gap-2">
                      <button
                        onClick={() => setSchedulePage(p => Math.max(1, p - 1))}
                        disabled={currentSchedulePage === 1}
                        className="px-4 py-2 border border-[#bfc9c4] rounded-lg text-sm font-semibold text-[#00342b] bg-white hover:bg-[#00342b]/5 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                      >
                        Previous
                      </button>
                      <button
                        onClick={() => setSchedulePage(p => Math.min(totalSchedulePages, p + 1))}
                        disabled={currentSchedulePage === totalSchedulePages}
                        className="px-4 py-2 border border-[#bfc9c4] rounded-lg text-sm font-semibold text-[#00342b] bg-white hover:bg-[#00342b]/5 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* ========================================================================= */}
      {/* VEHICLES TAB */}
      {/* ========================================================================= */}
      <section className={`space-y-6 ${activeTab === 'vehicles' ? 'block' : 'hidden'}`}>
        <div className="flex flex-wrap justify-between items-center gap-3 bg-white p-6 rounded-2xl border border-[#bfc9c4]/20 shadow-sm">
          <h2 className="text-xl font-bold text-[#00342b]">Your Vehicles</h2>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setShowAddDriverForm(!showAddDriverForm)
                if (showVehicleForm) setShowVehicleForm(false)
              }}
              className="bg-[#f2f4f5] text-[#00342b] border border-[#bfc9c4]/50 px-4 py-2.5 rounded-xl font-semibold hover:bg-[#e6e8e9] transition-all text-sm flex items-center gap-1"
            >
              <span className="material-symbols-outlined text-[20px]">{showAddDriverForm ? 'close' : 'person_add'}</span>
              {showAddDriverForm ? 'Close' : 'Add Driver'}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowVehicleForm(!showVehicleForm)
                if (showVehicleForm) {
                  setAddBusPhotoItems([])
                  setAddBusPhotoError(null)
                  setAddBusPhotoKey((k) => k + 1)
                }
                if (showAddDriverForm) setShowAddDriverForm(false)
              }}
              className="bg-gradient-to-r from-[#004d40] to-[#00affe] text-white px-5 py-2.5 rounded-xl font-semibold hover:shadow-lg hover:scale-105 transition-all text-sm flex items-center gap-1"
            >
              <span className="material-symbols-outlined text-[20px]">{showVehicleForm ? 'close' : 'add'}</span>
              {showVehicleForm ? 'Cancel' : 'Add Vehicle'}
            </button>
          </div>
        </div>

        {showAddDriverForm && (
          <form action={handleAddDriverSubmit} className="p-8 bg-white rounded-2xl border border-[#00342b]/20 space-y-6 shadow-lg shadow-[#00342b]/5">
            <div>
              <h3 className="font-bold text-lg text-[#00342b]">Add / Register Driver</h3>
              <p className="text-xs text-[#3f4945] mt-1">
                Drivers belong exclusively to your fleet and can sign in at <span className="font-mono font-semibold">/driver/login</span> using their 10-digit mobile number (or email) and PIN/password.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label className="block text-sm font-semibold text-[#3f4945] mb-2">Driver Name *</label>
                <input name="name" required minLength={2} placeholder="e.g., Bikram Das"
                  className="w-full px-4 py-3 rounded-xl border border-[#bfc9c4] focus:ring-2 focus:ring-[#00affe] outline-none bg-[#f8fafb]" />
              </div>
              <div>
                <label className="block text-sm font-semibold text-[#3f4945] mb-2">Mobile Number *</label>
                <input name="phone_number" required placeholder="e.g., 9876543210"
                  className="w-full px-4 py-3 rounded-xl border border-[#bfc9c4] focus:ring-2 focus:ring-[#00affe] outline-none bg-[#f8fafb]" />
              </div>
              <div>
                <label className="block text-sm font-semibold text-[#3f4945] mb-2">Email (optional)</label>
                <input name="email" type="email" placeholder="Auto-generated from mobile if blank"
                  className="w-full px-4 py-3 rounded-xl border border-[#bfc9c4] focus:ring-2 focus:ring-[#00affe] outline-none bg-[#f8fafb]" />
              </div>
              <div>
                <label className="block text-sm font-semibold text-[#3f4945] mb-2">Login PIN / Password * (min 6 chars)</label>
                <input name="password" type="password" required minLength={6} placeholder="e.g., 123456"
                  className="w-full px-4 py-3 rounded-xl border border-[#bfc9c4] focus:ring-2 focus:ring-[#00affe] outline-none bg-[#f8fafb]" />
              </div>
            </div>
            <div className="flex justify-end pt-2 border-t border-[#bfc9c4]/30">
              <button type="submit" disabled={loading}
                className="bg-[#00342b] text-white px-8 py-3 rounded-xl font-bold hover:bg-[#065043] transition-colors disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2">
                {loading ? (
                  <>
                    <span className="material-symbols-outlined animate-spin text-[18px]">progress_activity</span>
                    Processing...
                  </>
                ) : (
                  'Save Driver'
                )}
              </button>
            </div>
          </form>
        )}

        {showVehicleForm && (
          <form action={handleVehicleSubmit} className="p-8 bg-white rounded-2xl border border-[#00342b]/20 space-y-6 shadow-lg shadow-[#00342b]/5">
            <h3 className="font-bold text-lg text-[#00342b]">New Vehicle</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="block text-sm font-semibold text-[#3f4945] mb-2">Vehicle Name *</label>
                <input name="name" required minLength={2} maxLength={100}
                  className="w-full border border-[#bfc9c4] bg-[#f8fafb] rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-[#00affe]/50 focus:border-[#00affe] transition-all text-[#191c1d]"
                  placeholder="e.g., Shibam Coach 11" />
              </div>
              <div>
                <label className="block text-sm font-semibold text-[#3f4945] mb-2">Vehicle Type</label>
                <select name="vehicle_type" className="w-full border border-[#bfc9c4] bg-[#f8fafb] rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-[#00affe]/50 focus:border-[#00affe] transition-all text-[#191c1d]">
                  <option value="bus">Bus</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-semibold text-[#3f4945] mb-2">Capacity (Seats) *</label>
                <input name="capacity_seats" type="number" required min={1} max={100}
                  className="w-full border border-[#bfc9c4] bg-[#f8fafb] rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-[#00affe]/50 focus:border-[#00affe] transition-all text-[#191c1d]"
                  placeholder="40" />
              </div>
              <div>
                <label className="block text-sm font-semibold text-[#3f4945] mb-2">Registration Number</label>
                <input name="registration_number"
                  className="w-full border border-[#bfc9c4] bg-[#f8fafb] rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-[#00affe]/50 focus:border-[#00affe] transition-all text-[#191c1d]"
                  placeholder="AS10D5047-11" />
              </div>
              <div className="md:col-span-2">
                <label className="block text-sm font-semibold text-[#3f4945] mb-2">Features</label>
                <input name="features"
                  className="w-full border border-[#bfc9c4] bg-[#f8fafb] rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-[#00affe]/50 focus:border-[#00affe] transition-all text-[#191c1d]"
                  placeholder="AC • Luxury • Charging" />
              </div>
              <div className="md:col-span-2">
                <VehiclePhotoUploadField
                  key={addBusPhotoKey}
                  altText="New bus preview"
                  disabled={loading}
                  onItemsChange={(items, error) => {
                    setAddBusPhotoItems(items)
                    setAddBusPhotoError(error)
                  }}
                />
              </div>
            </div>
            <input type="hidden" name="is_active" value="true" />
            <div className="flex justify-end pt-4 border-t border-[#bfc9c4]/30">
              <button type="submit" disabled={loading}
                className="bg-[#00342b] text-white px-8 py-3 rounded-xl font-bold hover:bg-[#065043] transition-colors disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2">
                {loading ? (
                  <>
                    <span className="material-symbols-outlined animate-spin text-[18px]">progress_activity</span>
                    Processing...
                  </>
                ) : (
                  'Add Vehicle'
                )}
              </button>
            </div>
          </form>
        )}

        {/* Operator's Exclusive Drivers List */}
        <div className="bg-white rounded-2xl border border-[#bfc9c4]/30 overflow-hidden shadow-sm">
          <div className="bg-[#f2f4f5] px-6 py-3.5 border-b border-[#bfc9c4]/30 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#00342b] uppercase tracking-wider flex items-center gap-2">
              <span className="material-symbols-outlined text-[18px] text-[#006493]">badge</span>
              Your Drivers ({activeDrivers.length})
            </h3>
            <span className="text-[11px] font-medium text-[#707975]">
              Exclusive to your fleet — only you can assign or remove them
            </span>
          </div>
          {activeDrivers.length === 0 ? (
            <div className="px-6 py-6 text-sm text-[#707975] flex items-center gap-2">
              <span className="material-symbols-outlined text-[20px]">person_off</span>
              <span>No drivers added yet. Click &ldquo;Add Driver&rdquo; above to register a driver for your fleet.</span>
            </div>
          ) : (
            <div className="divide-y divide-[#bfc9c4]/20">
              {activeDrivers.map((d) => {
                const allottedBuses = sortedVehicles.filter((v) => v.assigned_driver_id === d.id)
                const isSuspended = d.verification_status === 'suspended'
                return (
                  <div
                    key={d.id}
                    className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#f8fafb] transition-colors"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-[#00342b]">{d.name}</span>
                        <span
                          className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${
                            isSuspended
                              ? 'bg-red-50 text-red-700 border-red-200'
                              : 'bg-[#e2f1ec] text-[#004d40] border-[#004d40]/20'
                          }`}
                        >
                          {isSuspended ? 'Suspended' : 'Verified'}
                        </span>
                      </div>
                      <div className="text-xs text-[#3f4945] flex flex-wrap items-center gap-x-3 gap-y-1">
                        {d.phone_number && <span>{d.phone_number}</span>}
                        {d.email && <span className="text-[#707975]">{d.email}</span>}
                      </div>
                      {allottedBuses.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          {allottedBuses.map((bus) => (
                            <span
                              key={bus.id}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold bg-[#e6f5ff] text-[#006493] px-2 py-0.5 rounded-full border border-[#00affe]/25"
                            >
                              <span className="material-symbols-outlined text-[13px]">directions_bus</span>
                              {bus.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => {
                        setDeleteDriverError(null)
                        setDriverToDelete(d)
                      }}
                      aria-label={`Remove driver ${d.name}`}
                      className="self-start sm:self-center shrink-0 flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold transition-all border bg-red-50 text-red-700 border-red-200 hover:bg-red-100 hover:border-red-300 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <span className="material-symbols-outlined text-[16px]">person_remove</span>
                      Remove
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Operator-wide Advance Seat Booking Window Panel */}
        {sortedVehicles.length > 0 && (() => {
          const parsedPreview =
            advanceLimitMode === 'unlimited'
              ? { valid: true as const, days: null }
              : parseAdvanceBookingDaysInput(advanceDaysInput)
          const previewDays = parsedPreview.valid ? parsedPreview.days : null
          const previewDateLabel =
            previewDays !== null
              ? formatIstDisplayDate(addCalendarDays(resolvedTodayIst, previewDays))
              : null

          const activeSelectedIds = selectedAdvanceVehicleIds.filter((id) =>
            sortedVehicles.some((v) => v.id === id)
          )

          return (
            <div className="bg-white rounded-2xl border border-[#bfc9c4]/40 overflow-hidden shadow-sm">
              <div className="bg-[#f2f4f5] px-6 py-3.5 border-b border-[#bfc9c4]/30 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#00342b] uppercase tracking-wider flex items-center gap-2">
                  <span className="material-symbols-outlined text-[18px] text-[#006493]">date_range</span>
                  Advance Seat Booking Limit
                </h3>
                <span className="text-[11px] font-medium text-[#707975]">
                  Applies only to your buses (ticket seat booking)
                </span>
              </div>

              <div className="p-5 sm:p-6 space-y-5">
                {/* Step 1: Scope */}
                <div className="space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-[#3f4945]">
                    1. Apply To
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setAdvanceScope('all')}
                      className={`px-4 py-2 rounded-xl text-xs font-bold border transition flex items-center gap-1.5 ${
                        advanceScope === 'all'
                          ? 'bg-[#00342b] text-white border-[#00342b] shadow-sm'
                          : 'bg-white text-[#3f4945] border-[#bfc9c4]/60 hover:bg-[#f8fafb]'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[16px]">select_all</span>
                      All My Buses ({sortedVehicles.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setAdvanceScope('selected')}
                      className={`px-4 py-2 rounded-xl text-xs font-bold border transition flex items-center gap-1.5 ${
                        advanceScope === 'selected'
                          ? 'bg-[#00342b] text-white border-[#00342b] shadow-sm'
                          : 'bg-white text-[#3f4945] border-[#bfc9c4]/60 hover:bg-[#f8fafb]'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[16px]">checklist</span>
                      Selected Buses ({activeSelectedIds.length})
                    </button>
                  </div>

                  {advanceScope === 'selected' && (
                    <div className="mt-3 p-3.5 rounded-xl bg-[#f8fafb] border border-[#bfc9c4]/40 space-y-2.5">
                      <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-[#3f4945]">
                        <span>Choose which buses to update</span>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => setSelectedAdvanceVehicleIds(sortedVehicles.map((v) => v.id))}
                            className="text-[#006493] hover:underline"
                          >
                            Select All
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedAdvanceVehicleIds([])}
                            className="text-[#707975] hover:underline"
                          >
                            Clear
                          </button>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {sortedVehicles.map((bus) => {
                          const checked = activeSelectedIds.includes(bus.id)
                          const limit = getEffectiveAdvanceBookingDays(bus)
                          return (
                            <label
                              key={bus.id}
                              className={`cursor-pointer select-none inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                                checked
                                  ? 'bg-[#e6f5ff] border-[#00affe] text-[#00342b]'
                                  : 'bg-white border-[#bfc9c4]/60 text-[#3f4945] hover:bg-gray-50'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleAdvanceVehicleSelection(bus.id)}
                                className="w-3.5 h-3.5 accent-[#00342b] rounded"
                              />
                              <span>{bus.name}</span>
                              <span
                                className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                                  limit === null
                                    ? 'bg-gray-100 text-gray-600'
                                    : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {formatAdvanceBookingLimitLabel(limit)}
                              </span>
                            </label>
                          )
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Step 2: Limit Picker */}
                <div className="space-y-2.5">
                  <div className="text-xs font-bold uppercase tracking-wider text-[#3f4945]">
                    2. Maximum Days in Advance
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { label: 'Same Day (0)', value: 0 },
                      { label: '1 Day', value: 1 },
                      { label: '2 Days', value: 2 },
                      { label: '3 Days', value: 3 },
                      { label: '7 Days', value: 7 },
                      { label: '14 Days', value: 14 },
                    ].map((preset) => {
                      const isActive =
                        advanceLimitMode === 'limited' &&
                        Number(advanceDaysInput) === preset.value &&
                        advanceDaysInput.trim() !== ''
                      return (
                        <button
                          key={preset.value}
                          type="button"
                          onClick={() => {
                            setAdvanceLimitMode('limited')
                            setAdvanceDaysInput(String(preset.value))
                          }}
                          className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border transition ${
                            isActive
                              ? 'bg-[#00affe] text-[#003f5f] border-[#00affe] shadow-xs'
                              : 'bg-white text-[#3f4945] border-[#bfc9c4]/60 hover:bg-[#f8fafb]'
                          }`}
                        >
                          {preset.label}
                        </button>
                      )
                    })}
                    <button
                      type="button"
                      onClick={() => setAdvanceLimitMode('unlimited')}
                      className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border transition ${
                        advanceLimitMode === 'unlimited'
                          ? 'bg-[#00affe] text-[#003f5f] border-[#00affe] shadow-xs'
                          : 'bg-white text-[#3f4945] border-[#bfc9c4]/60 hover:bg-[#f8fafb]'
                      }`}
                    >
                      No Limit
                    </button>
                  </div>

                  {advanceLimitMode === 'limited' && (
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <label htmlFor="advance-days-custom" className="text-xs font-semibold text-[#3f4945]">
                        Custom days:
                      </label>
                      <input
                        id="advance-days-custom"
                        type="number"
                        min={MIN_ADVANCE_BOOKING_DAYS}
                        max={MAX_ADVANCE_BOOKING_DAYS}
                        step={1}
                        value={advanceDaysInput}
                        onChange={(e) => setAdvanceDaysInput(e.target.value)}
                        className="w-24 px-3 py-2 rounded-xl border border-[#bfc9c4] bg-[#f8fafb] text-sm font-bold text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
                      />
                      <span className="text-xs text-[#707975]">
                        (0 = today only, max {MAX_ADVANCE_BOOKING_DAYS} days)
                      </span>
                    </div>
                  )}
                </div>

                {/* Live Preview + Submit */}
                <div className="pt-3 border-t border-[#bfc9c4]/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-xs text-[#3f4945] flex items-start gap-2">
                    <span className="material-symbols-outlined text-[16px] text-[#006493] shrink-0 mt-0.5">
                      info
                    </span>
                    {advanceLimitMode === 'unlimited' ? (
                      <span>
                        Customers can book seats for <strong>any available future date</strong>.
                      </span>
                    ) : !parsedPreview.valid ? (
                      <span className="text-red-700 font-semibold">{parsedPreview.error}</span>
                    ) : previewDays === 0 ? (
                      <span>
                        Customers can book seats for <strong>today only</strong> ({previewDateLabel}).
                      </span>
                    ) : (
                      <span>
                        Customers can book seats from today up to{' '}
                        <strong>{previewDateLabel}</strong> ({previewDays}{' '}
                        {previewDays === 1 ? 'day' : 'days'} ahead).
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={
                      applyingAdvanceLimit ||
                      (advanceLimitMode === 'limited' && !parsedPreview.valid) ||
                      (advanceScope === 'selected' && activeSelectedIds.length === 0)
                    }
                    onClick={handleApplyAdvanceLimit}
                    className="shrink-0 bg-[#00342b] hover:bg-[#065043] text-white px-5 py-2.5 rounded-xl text-xs font-bold shadow-sm transition disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                  >
                    {applyingAdvanceLimit ? (
                      <>
                        <span className="material-symbols-outlined animate-spin text-[16px]">
                          progress_activity
                        </span>
                        Applying...
                      </>
                    ) : (
                      <>
                        <span className="material-symbols-outlined text-[16px]">check_circle</span>
                        {advanceScope === 'all'
                          ? `Apply to All Buses (${sortedVehicles.length})`
                          : `Apply to Selected (${activeSelectedIds.length})`}
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          )
        })()}

        {sortedVehicles.length === 0 ? (
          <div className="text-center py-12 bg-white rounded-2xl border-2 border-dashed border-[#bfc9c4]/50">
            <span className="material-symbols-outlined text-[48px] text-[#707975] mb-3">directions_bus</span>
            <p className="text-[#3f4945] text-lg font-medium">No vehicles registered yet.</p>
            <p className="text-sm text-[#707975] mt-1">Click the button above to add your first vehicle.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {sortedVehicles.map((v) => {
              const vehicleImages = getVehicleImages(v)
              return (
              <div key={v.id} className="glass-card p-5 rounded-xl border border-white/40 flex flex-col gap-4 group hover:-translate-y-1 transition-transform duration-300">
                <OperatorVehicleImageSlider
                  name={v.name}
                  registrationNumber={v.registration_number}
                  seats={v.capacity_seats}
                  features={v.features}
                  images={vehicleImages}
                  heightClassName="h-40"
                  sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw"
                />
                <div className="space-y-1">
                  <h3 className="font-bold text-xl text-[#00342b]">{v.name}</h3>
                  <div className="flex items-center gap-2 text-[#3f4945]">
                    <span className="material-symbols-outlined text-[18px]">license</span>
                    <span className="text-sm font-mono font-medium">{v.registration_number || 'No reg number'}</span>
                  </div>
                </div>
                <div className="pt-4 space-y-3 border-t border-[#bfc9c4]/30">
                  <div className="flex justify-between items-center text-sm">
                    <div className="flex items-center gap-1.5 text-[#006493]">
                      <span className="material-symbols-outlined text-[18px]">airline_seat_recline_extra</span>
                      <span className="font-semibold">{v.capacity_seats} Seats</span>
                    </div>
                    <span className={`px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider rounded-full ${v.is_active ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                      {v.is_active ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                  {v.features && (
                    <div className="flex items-start gap-1.5 text-sm">
                      <span className="material-symbols-outlined text-[18px] text-[#00342b]">stars</span>
                      <span className="text-[#3f4945] font-medium truncate">{v.features}</span>
                    </div>
                  )}
                  <div className="pt-2 border-t border-[#bfc9c4]/20 space-y-1.5">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-[#3f4945] flex items-center gap-1">
                      <span className="material-symbols-outlined text-[15px] text-[#006493]">badge</span>
                      Allotted Driver (GPS)
                    </label>
                    <select
                      value={v.assigned_driver_id || ''}
                      disabled={allottingVehicleId === v.id}
                      onChange={(e) => handleAssignVehicleDriver(v.id, e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#bfc9c4] bg-white text-xs font-semibold text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe] disabled:opacity-50"
                    >
                      <option value="">-- Unassigned --</option>
                      {activeDrivers.map((d) => (
                        <option
                          key={d.id}
                          value={d.id}
                          disabled={d.verification_status === 'suspended'}
                        >
                          {d.name} {d.phone_number ? `(${d.phone_number})` : d.email ? `(${d.email})` : ''}
                          {d.verification_status === 'suspended' ? ' (Suspended)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  {/* Real-time Seat Booking Availability Toggle */}
                  {(() => {
                    const seatBookingOn =
                      v.id in seatBookingOverrides
                        ? seatBookingOverrides[v.id]
                        : v.seat_booking_enabled !== false
                    const isUpdating = togglingSeatBookingId === v.id
                    return (
                      <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#f8fafb] border border-[#bfc9c4]/40">
                        <div className="min-w-0">
                          <div className="text-[11px] font-bold text-[#00342b] flex items-center gap-1.5">
                            <span
                              className={`w-2 h-2 rounded-full ${
                                seatBookingOn ? 'bg-emerald-500 animate-pulse' : 'bg-gray-400'
                              }`}
                            />
                            Seat Booking
                          </div>
                          <div className="text-[10px] text-[#3f4945]">
                            {seatBookingOn ? 'Open for customers (Live)' : 'Turned off (Hidden)'}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={isUpdating}
                          onClick={() => handleToggleSeatBooking(v.id, seatBookingOn)}
                          aria-pressed={seatBookingOn}
                          className={`px-3 py-1.5 rounded-lg text-[11px] font-extrabold transition flex items-center gap-1 disabled:opacity-60 ${
                            seatBookingOn
                              ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                              : 'bg-gray-200 hover:bg-gray-300 text-gray-700'
                          }`}
                        >
                          {isUpdating ? (
                            <>
                              <span className="material-symbols-outlined animate-spin text-[13px]">
                                progress_activity
                              </span>
                              ...
                            </>
                          ) : seatBookingOn ? (
                            'ON'
                          ) : (
                            'OFF'
                          )}
                        </button>
                      </div>
                    )
                  })()}

                  {/* Per-Bus Advance Seat Booking Limit */}
                  {(() => {
                    const effectiveLimit = getEffectiveAdvanceBookingDays(v)
                    const isUpdatingLimit = updatingAdvanceVehicleId === v.id
                    const standardValues = [0, 1, 2, 3, 7, 14]
                    const isCustomValue =
                      effectiveLimit !== null && !standardValues.includes(effectiveLimit)
                    return (
                      <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#f8fafb] border border-[#bfc9c4]/40">
                        <div className="min-w-0">
                          <div className="text-[11px] font-bold text-[#00342b] flex items-center gap-1">
                            <span className="material-symbols-outlined text-[14px] text-[#006493]">
                              event_available
                            </span>
                            Advance Window
                          </div>
                          <div className="text-[10px] text-[#3f4945]">
                            {formatAdvanceBookingLimitLabel(effectiveLimit)}
                          </div>
                        </div>
                        <select
                          aria-label={`Advance seat booking limit for ${v.name}`}
                          value={effectiveLimit === null ? 'unlimited' : String(effectiveLimit)}
                          disabled={isUpdatingLimit}
                          onChange={(e) => handleSingleVehicleAdvanceLimitChange(v.id, e.target.value)}
                          className="px-2.5 py-1.5 rounded-lg border border-[#bfc9c4] bg-white text-[11px] font-bold text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe] disabled:opacity-60"
                        >
                          <option value="unlimited">No limit</option>
                          <option value="0">Same day (0)</option>
                          <option value="1">Up to 1 day</option>
                          <option value="2">Up to 2 days</option>
                          <option value="3">Up to 3 days</option>
                          <option value="7">Up to 7 days</option>
                          <option value="14">Up to 14 days</option>
                          {isCustomValue && (
                            <option value={String(effectiveLimit)}>
                              Up to {effectiveLimit} days
                            </option>
                          )}
                        </select>
                      </div>
                    )
                  })()}

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingDetailsVehicle(v)}
                      className="py-2 px-3 rounded-xl bg-white hover:bg-gray-50 border border-[#bfc9c4]/60 text-[#00342b] text-xs font-bold transition flex items-center justify-center gap-1.5"
                    >
                      <span className="material-symbols-outlined text-[16px] text-[#006493]">
                        edit
                      </span>
                      Edit Bus
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingLayoutVehicle(v)}
                      className="py-2 px-3 rounded-xl bg-[#f0f9f6] hover:bg-[#e2f1ec] border border-[#004d40]/20 text-[#00342b] text-xs font-bold transition flex items-center justify-center gap-1.5"
                    >
                      <span className="material-symbols-outlined text-[16px] text-[#004d40]">
                        event_seat
                      </span>
                      {v.seat_layout ? 'Layout (Custom)' : 'Seat Layout'}
                    </button>
                  </div>
                </div>
              </div>
              )
            })}
          </div>
        )}
      </section>

      {/* ========================================================================= */}
      {/* ROUTES TAB */}
      {/* ========================================================================= */}
      <section className={`space-y-6 ${activeTab === 'routes' ? 'block' : 'hidden'}`}>
        <div className="flex flex-wrap justify-between items-center gap-3 bg-white p-6 rounded-2xl border border-[#bfc9c4]/20 shadow-sm">
          <div>
            <h2 className="text-xl font-bold text-[#00342b]">Your Routes</h2>
            <p className="text-xs text-[#707975] mt-0.5">{availableLocations.length} destinations available for routes &amp; search</p>
          </div>
          {isVerified ? (
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setAddLocationError(null)
                  setShowAddLocationModal(true)
                }}
                className="bg-[#f0f9f6] text-[#00342b] border border-[#004d40]/25 px-4 py-2.5 rounded-xl font-semibold hover:bg-[#e2f1ec] transition-all text-sm flex items-center gap-1.5"
              >
                <span className="material-symbols-outlined text-[19px]">add_location_alt</span>
                Add Destination
              </button>
              <button
                onClick={() => setShowRouteForm(!showRouteForm)}
                className="bg-gradient-to-r from-[#004d40] to-[#00affe] text-white px-5 py-2.5 rounded-xl font-semibold hover:shadow-lg hover:scale-105 transition-all text-sm flex items-center gap-1"
              >
                <span className="material-symbols-outlined text-[20px]">{showRouteForm ? 'close' : 'add'}</span>
                {showRouteForm ? 'Cancel' : 'Add Route'}
              </button>
            </div>
          ) : (
            <span className="text-xs font-bold text-yellow-700 bg-yellow-100 px-3 py-1.5 rounded-full border border-yellow-200 flex items-center gap-1">
              <span className="material-symbols-outlined text-[16px]">warning</span>
              Verification required
            </span>
          )}
        </div>

        {showRouteForm && isVerified && (
          <form action={handleRouteSubmit} className="p-8 bg-white rounded-2xl border border-[#00342b]/20 space-y-6 shadow-lg shadow-[#00342b]/5">
            <h3 className="font-bold text-lg text-[#00342b]">New Route</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="block text-sm font-semibold text-[#3f4945]">Origin *</label>
                  <button
                    type="button"
                    onClick={() => {
                      setAddLocationError(null)
                      setShowAddLocationModal(true)
                    }}
                    className="text-xs font-bold text-[#006493] hover:underline flex items-center gap-0.5"
                  >
                    <span className="material-symbols-outlined text-[14px]">add</span>
                    New location
                  </button>
                </div>
                <select name="origin_id" required className="w-full border border-[#bfc9c4] bg-[#f8fafb] rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-[#00affe]/50 focus:border-[#00affe] transition-all text-[#191c1d]">
                  <option value="">Select Origin</option>
                  {availableLocations.map(loc => (
                    <option key={loc.id} value={loc.id}>{loc.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="block text-sm font-semibold text-[#3f4945]">Destination *</label>
                  <button
                    type="button"
                    onClick={() => {
                      setAddLocationError(null)
                      setShowAddLocationModal(true)
                    }}
                    className="text-xs font-bold text-[#006493] hover:underline flex items-center gap-0.5"
                  >
                    <span className="material-symbols-outlined text-[14px]">add</span>
                    New destination
                  </button>
                </div>
                <select name="destination_id" required className="w-full border border-[#bfc9c4] bg-[#f8fafb] rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-[#00affe]/50 focus:border-[#00affe] transition-all text-[#191c1d]">
                  <option value="">Select Destination</option>
                  {availableLocations.map(loc => (
                    <option key={loc.id} value={loc.id}>{loc.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-semibold text-[#3f4945] mb-2">Distance (km)</label>
                <input name="distance_km" type="number" step="0.1" min="0"
                  className="w-full border border-[#bfc9c4] bg-[#f8fafb] rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-[#00affe]/50 focus:border-[#00affe] transition-all text-[#191c1d]"
                  placeholder="e.g., 45.5" />
              </div>
              <div>
                <label className="block text-sm font-semibold text-[#3f4945] mb-2">Estimated Duration (mins)</label>
                <input name="estimated_duration_mins" type="number" min="1"
                  className="w-full border border-[#bfc9c4] bg-[#f8fafb] rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-[#00affe]/50 focus:border-[#00affe] transition-all text-[#191c1d]"
                  placeholder="e.g., 90" />
              </div>
            </div>

            {/* ── Intermediate Stops Builder ── */}
            <div className="space-y-3 pt-2">
              <div className="flex items-center justify-between">
                <label className="text-sm font-bold text-[#3f4945]">
                  Intermediate Stops
                  <span className="ml-2 text-xs font-normal text-[#707975]">(optional — saved with the route)</span>
                </label>
                <button
                  type="button"
                  onClick={() => setNewRouteStops(prev => [...prev, { location_id: null, custom_name: '' }])}
                  className="flex items-center gap-1 text-xs font-bold text-[#00affe] hover:text-[#009ae0] transition"
                >
                  <span className="material-symbols-outlined text-[16px]">add_circle</span>
                  Add Stop
                </button>
              </div>

              {newRouteStops.length > 0 && (
                <div className="space-y-2 bg-[#f8fafb] rounded-xl p-4 border border-[#bfc9c4]/30">
                  {newRouteStops.map((stop, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <span className="text-[#707975] text-xs font-bold w-5 text-center">{idx + 1}</span>
                      <select
                        value={stop.location_id || ''}
                        onChange={e => {
                          const locId = e.target.value
                          const locName = availableLocations.find(l => l.id === locId)?.name || ''
                          setNewRouteStops(prev => prev.map((s, i) =>
                            i === idx ? { location_id: locId || null, custom_name: locId ? locName : s.custom_name } : s
                          ))
                        }}
                        className="flex-1 border border-[#bfc9c4] bg-white rounded-lg px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#00affe]/40 focus:border-[#00affe] text-[#191c1d]"
                      >
                        <option value="">— Pick from locations —</option>
                        {availableLocations.map(loc => (
                          <option key={loc.id} value={loc.id}>{loc.name}</option>
                        ))}
                      </select>
                      <span className="text-[#bfc9c4] text-xs font-semibold shrink-0">or</span>
                      <input
                        type="text"
                        value={stop.custom_name}
                        onChange={e => setNewRouteStops(prev => prev.map((s, i) =>
                          i === idx ? { location_id: null, custom_name: e.target.value } : s
                        ))}
                        placeholder="Custom stop name"
                        className="flex-1 border border-[#bfc9c4] bg-white rounded-lg px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#00affe]/40 focus:border-[#00affe] text-[#191c1d]"
                      />
                      <button
                        type="button"
                        onClick={() => setNewRouteStops(prev => prev.filter((_, i) => i !== idx))}
                        className="p-1.5 text-red-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition"
                      >
                        <span className="material-symbols-outlined text-[18px]">delete</span>
                      </button>
                    </div>
                  ))}
                  <p className="text-[11px] text-[#707975] pt-1">
                    ℹ️ Stops will be saved after the route is created. Use the stop editor on the route card below.
                  </p>
                </div>
              )}
            </div>

            <div className="flex justify-end pt-4 border-t border-[#bfc9c4]/30">
              <button type="submit" disabled={loading}
                className="bg-[#00342b] text-white px-8 py-3 rounded-xl font-bold hover:bg-[#065043] transition-colors disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2">
                {loading ? (
                  <>
                    <span className="material-symbols-outlined animate-spin text-[18px]">progress_activity</span>
                    Processing...
                  </>
                ) : (
                  'Create Route'
                )}
              </button>
            </div>
          </form>
        )}

        {/* Destinations Created by This Operator */}
        {isVerified && ownedLocations.length > 0 && (
          <div className="bg-white rounded-2xl border border-[#bfc9c4]/30 overflow-hidden shadow-sm">
            <div className="bg-[#f2f4f5] px-6 py-3.5 border-b border-[#bfc9c4]/30 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[#00342b] uppercase tracking-wider flex items-center gap-2">
                <span className="material-symbols-outlined text-[18px] text-[#004d40]">location_on</span>
                Destinations You Added ({ownedLocations.length})
              </h3>
              <span className="text-[11px] font-medium text-[#707975]">
                Only destinations you created can be removed
              </span>
            </div>
            <div className="p-5 flex flex-wrap gap-2">
              {ownedLocations.map((loc) => (
                <div
                  key={loc.id}
                  className="inline-flex items-center gap-1.5 pl-3 pr-1.5 py-1.5 rounded-full text-xs font-semibold bg-[#f0f9f6] text-[#00342b] border border-[#004d40]/20"
                >
                  <span>{loc.name}</span>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setDeleteLocationError(null)
                      setLocationToDelete({ id: loc.id, name: loc.name })
                    }}
                    aria-label={`Remove destination ${loc.name}`}
                    title={`Remove destination ${loc.name}`}
                    className="w-5 h-5 rounded-full inline-flex items-center justify-center text-red-600 hover:bg-red-100 hover:text-red-700 transition disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-[14px]">close</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Owned Routes */}
        {ownedRoutes.length > 0 && (
          <div className="bg-white rounded-2xl border border-[#bfc9c4]/30 overflow-hidden shadow-sm">
            <div className="bg-[#f2f4f5] px-6 py-4 border-b border-[#bfc9c4]/30">
              <h3 className="text-sm font-bold text-[#00342b] uppercase tracking-wider">Your Custom Routes</h3>
            </div>
            <div className="divide-y divide-[#bfc9c4]/20">
              {ownedRoutes.map((r) => {
                const stops: RouteStopItem[] = ((r.route_stops as RouteStopItem[]) || []).sort((a, b) => (a.stop_order ?? 0) - (b.stop_order ?? 0))
                const isEditingThisRoute = editStopsRouteId === r.id

                return (
                  <div key={r.id} className="flex flex-col">
                    {/* Route header row */}
                    <div className="px-6 py-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-[#f8fafb] transition-colors">
                      <div className="flex items-center gap-3">
                        <span className="material-symbols-outlined text-[#00affe]">route</span>
                        <span className="text-lg font-bold text-[#191c1d]">{r.origin?.name} <span className="text-[#bfc9c4] mx-2">→</span> {r.destination?.name}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-sm">
                        {r.distance_km && <span className="flex items-center gap-1 text-[#3f4945] bg-[#eceeef] px-3 py-1 rounded-full"><span className="material-symbols-outlined text-[16px]">straighten</span>{r.distance_km} km</span>}
                        {r.estimated_duration_mins && <span className="flex items-center gap-1 text-[#3f4945] bg-[#eceeef] px-3 py-1 rounded-full"><span className="material-symbols-outlined text-[16px]">schedule</span>{r.estimated_duration_mins} min</span>}
                        <span className="bg-[#00342b] text-white px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider">Owned</span>
                        <button
                          onClick={() => {
                            if (isEditingThisRoute) {
                              setEditStopsRouteId(null)
                              setEditingStops([])
                            } else {
                              setEditStopsRouteId(r.id)
                              setEditingStops(
                                stops.map((s) => ({
                                  location_id: s.location_id || null,
                                  custom_name: s.locations?.name || s.custom_name || '',
                                }))
                              )
                            }
                          }}
                          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all border ${
                            isEditingThisRoute
                              ? 'bg-[#00342b] text-white border-[#00342b]'
                              : 'bg-white text-[#00342b] border-[#00342b]/30 hover:bg-[#00342b]/5'
                          }`}
                        >
                          <span className="material-symbols-outlined text-[16px]">
                            {isEditingThisRoute ? 'close' : 'edit_location_alt'}
                          </span>
                          {isEditingThisRoute ? 'Cancel' : `Stops (${stops.length})`}
                        </button>
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() =>
                            setRouteToDelete({
                              id: r.id,
                              label: `${r.origin?.name || 'Origin'} → ${r.destination?.name || 'Destination'}`,
                            })
                          }
                          aria-label={`Delete route ${r.origin?.name || ''} to ${r.destination?.name || ''}`}
                          className="flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold transition-all border bg-red-50 text-red-700 border-red-200 hover:bg-red-100 hover:border-red-300 disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <span className="material-symbols-outlined text-[16px]">delete</span>
                          Delete
                        </button>
                      </div>
                    </div>

                    {/* Inline stop path display (collapsed view) */}
                    {!isEditingThisRoute && stops.length > 0 && (
                      <div className="px-6 pb-4 flex flex-wrap items-center gap-1 text-sm">
                        <span className="text-[#00342b] font-semibold">{r.origin?.name}</span>
                        {stops.map((s, idx: number) => (
                          <span key={idx} className="flex items-center gap-1">
                            <span className="text-[#bfc9c4]">→</span>
                            <span className="bg-[#f2f4f5] text-[#3f4945] px-2.5 py-0.5 rounded-full text-xs font-semibold border border-[#bfc9c4]/30">
                              {s.locations?.name || s.custom_name}
                            </span>
                          </span>
                        ))}
                        <span className="text-[#bfc9c4]">→</span>
                        <span className="text-[#00342b] font-semibold">{r.destination?.name}</span>
                      </div>
                    )}

                    {/* Expanded stop editor */}
                    {isEditingThisRoute && (
                      <div className="px-6 pb-6 space-y-4 bg-[#f8fafb] border-t border-[#bfc9c4]/20">
                        <div className="flex items-center justify-between pt-4">
                          <h4 className="text-sm font-bold text-[#00342b] flex items-center gap-2">
                            <span className="material-symbols-outlined text-[18px] text-[#00affe]">edit_location_alt</span>
                            Edit Intermediate Stops
                          </h4>
                          <button
                            type="button"
                            onClick={() => setEditingStops(prev => [...prev, { location_id: null, custom_name: '' }])}
                            className="flex items-center gap-1 text-xs font-bold text-[#00affe] hover:text-[#009ae0] transition"
                          >
                            <span className="material-symbols-outlined text-[16px]">add_circle</span>
                            Add Stop
                          </button>
                        </div>

                        {/* Visual route path */}
                        <div className="flex flex-wrap items-center gap-1 text-xs pb-2">
                          <span className="bg-[#00342b] text-white px-2.5 py-1 rounded-full font-bold">{r.origin?.name}</span>
                          {editingStops.map((_, idx) => (
                            <span key={idx} className="flex items-center gap-1">
                              <span className="text-[#bfc9c4] font-bold">→</span>
                              <span className="bg-[#cae6ff] text-[#00342b] px-2.5 py-1 rounded-full font-semibold border border-[#00affe]/20">Stop {idx + 1}</span>
                            </span>
                          ))}
                          <span className="text-[#bfc9c4] font-bold">→</span>
                          <span className="bg-[#00342b] text-white px-2.5 py-1 rounded-full font-bold">{r.destination?.name}</span>
                        </div>

                        {editingStops.length === 0 && (
                          <p className="text-sm text-[#707975] py-2">No intermediate stops yet. Click &ldquo;Add Stop&rdquo; to begin.</p>
                        )}

                        <div className="space-y-2">
                          {editingStops.map((stop, idx) => (
                            <div key={idx} className="flex items-center gap-2">
                              <span className="text-[#707975] text-xs font-bold w-5 text-center shrink-0">{idx + 1}</span>
                              <select
                                value={stop.location_id || ''}
                                onChange={e => {
                                  const locId = e.target.value
                                  const locName = availableLocations.find(l => l.id === locId)?.name || ''
                                  setEditingStops(prev => prev.map((s, i) =>
                                    i === idx ? { location_id: locId || null, custom_name: locId ? locName : s.custom_name } : s
                                  ))
                                }}
                                className="flex-1 border border-[#bfc9c4] bg-white rounded-lg px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#00affe]/40 focus:border-[#00affe] text-[#191c1d]"
                              >
                                <option value="">— Pick from locations —</option>
                                {availableLocations.map(loc => (
                                  <option key={loc.id} value={loc.id}>{loc.name}</option>
                                ))}
                              </select>
                              <span className="text-[#bfc9c4] text-xs font-semibold shrink-0">or</span>
                              <input
                                type="text"
                                value={stop.location_id ? (availableLocations.find(l => l.id === stop.location_id)?.name || stop.custom_name) : stop.custom_name}
                                onChange={e => setEditingStops(prev => prev.map((s, i) =>
                                  i === idx ? { location_id: null, custom_name: e.target.value } : s
                                ))}
                                placeholder="Custom stop name"
                                className="flex-1 border border-[#bfc9c4] bg-white rounded-lg px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#00affe]/40 focus:border-[#00affe] text-[#191c1d]"
                              />
                              {/* Move up */}
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => setEditingStops(prev => {
                                  const arr = [...prev]
                                  ;[arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]]
                                  return arr
                                })}
                                className="p-1.5 text-[#707975] hover:text-[#191c1d] hover:bg-[#e6e8e9] rounded-lg transition disabled:opacity-30"
                                title="Move up"
                              >
                                <span className="material-symbols-outlined text-[18px]">arrow_upward</span>
                              </button>
                              {/* Move down */}
                              <button
                                type="button"
                                disabled={idx === editingStops.length - 1}
                                onClick={() => setEditingStops(prev => {
                                  const arr = [...prev]
                                  ;[arr[idx], arr[idx + 1]] = [arr[idx + 1], arr[idx]]
                                  return arr
                                })}
                                className="p-1.5 text-[#707975] hover:text-[#191c1d] hover:bg-[#e6e8e9] rounded-lg transition disabled:opacity-30"
                                title="Move down"
                              >
                                <span className="material-symbols-outlined text-[18px]">arrow_downward</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingStops(prev => prev.filter((_, i) => i !== idx))}
                                className="p-1.5 text-red-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition"
                              >
                                <span className="material-symbols-outlined text-[18px]">delete</span>
                              </button>
                            </div>
                          ))}
                        </div>

                        <div className="flex justify-end gap-3 pt-2 border-t border-[#bfc9c4]/20">
                          <button
                            type="button"
                            onClick={() => { setEditStopsRouteId(null); setEditingStops([]) }}
                            className="px-5 py-2 rounded-xl text-sm font-bold text-[#3f4945] border border-[#bfc9c4]/40 hover:bg-[#e6e8e9] transition"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={handleSaveEditingStops}
                            disabled={loading}
                            className="px-6 py-2 rounded-xl text-sm font-bold bg-[#00342b] text-white hover:bg-[#065043] transition disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-2"
                          >
                            {loading ? (
                              <><span className="material-symbols-outlined animate-spin text-[18px]">progress_activity</span> Processing...</>
                            ) : (
                              <><span className="material-symbols-outlined text-[18px]">save</span> Save Stops</>
                            )}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* Global Routes */}
        {globalRoutes.length > 0 && (
          <div className="space-y-1">
            <div className="bg-[#f2f4f5] px-6 py-4 rounded-2xl border border-[#bfc9c4]/30">
              <h3 className="text-sm font-bold text-[#707975] uppercase tracking-wider">System Routes (Read-Only)</h3>
            </div>
            <div className="space-y-3 pt-1">
              {globalRoutes.map((r) => {
                const stops: RouteStopItem[] = ((r.route_stops as RouteStopItem[]) || []).sort((a, b) => (a.stop_order ?? 0) - (b.stop_order ?? 0))
                return (
                  <div key={r.id} className="bg-white rounded-2xl border border-[#bfc9c4]/30 px-6 py-5 hover:bg-[#f8fafb] hover:shadow-sm transition-all opacity-80">
                    {/* Route header */}
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <span className="material-symbols-outlined text-[#707975]">route</span>
                        <span className="text-base font-semibold text-[#3f4945]">
                          {r.origin?.name} <span className="text-[#bfc9c4] mx-2">→</span> {r.destination?.name}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-sm">
                        {r.distance_km && <span className="text-[#707975]">{r.distance_km} km</span>}
                        {r.estimated_duration_mins && <span className="text-[#707975]"> • {r.estimated_duration_mins} min</span>}
                        <span className="bg-[#e1e3e4] text-[#3f4945] px-2.5 py-0.5 rounded-full text-xs font-bold uppercase tracking-wider">
                          {stops.length} stop{stops.length !== 1 ? 's' : ''}
                        </span>
                      </div>
                    </div>

                    {/* Intermediate stops pill-chain */}
                    {stops.length > 0 && (
                      <div className="mt-3 flex flex-wrap items-center gap-1 text-xs">
                        <span className="bg-[#00342b] text-white px-2.5 py-1 rounded-full font-bold shrink-0">
                          {r.origin?.name}
                        </span>
                        {stops.map((s, idx: number) => (
                          <span key={idx} className="flex items-center gap-1">
                            <span className="text-[#bfc9c4] font-bold">→</span>
                            <span className="bg-[#f2f4f5] text-[#3f4945] px-2.5 py-1 rounded-full font-semibold border border-[#bfc9c4]/30">
                              {s.locations?.name || s.custom_name}
                            </span>
                          </span>
                        ))}
                        <span className="text-[#bfc9c4] font-bold">→</span>
                        <span className="bg-[#00342b] text-white px-2.5 py-1 rounded-full font-bold shrink-0">
                          {r.destination?.name}
                        </span>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </section>

      {/* ========================================================================= */}
      {/* MODAL 1: CREATE RECURRING TEMPLATE MODAL */}
      {/* ========================================================================= */}
      {showTemplateModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 md:p-8 shadow-2xl border border-white/60 space-y-6 my-8 animate-scaleUp">
            <div className="flex items-start justify-between border-b border-[#bfc9c4]/20 pb-4">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-[#00affe] bg-[#00affe]/10 px-3 py-1 rounded-full">
                  Automated Schedule Rule
                </span>
                <h3 className="text-2xl font-bold text-[#00342b] mt-2">Create Recurring Schedule Template</h3>
                <p className="text-xs text-[#3f4945] mt-1">
                  Runs will automatically materialize every night for the next 14 days on a rolling basis.
                </p>
              </div>
              <button
                onClick={() => setShowTemplateModal(false)}
                className="p-1.5 rounded-full hover:bg-gray-100 text-[#707975] hover:text-[#191c1d] transition"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <form onSubmit={handleCreateTemplateSubmit} className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Vehicle */}
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-[#3f4945] mb-2">1. Vehicle *</label>
                  <select
                    value={templateVehicleId}
                    onChange={(e) => {
                      setTemplateVehicleId(e.target.value)
                      const v = sortedVehicles.find(veh => veh.id === e.target.value)
                      if (v) setTemplateTotalSeats(v.capacity_seats)
                    }}
                    required
                    className="w-full border border-[#bfc9c4] bg-[#f8fafb] rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-[#00affe]/50 text-sm font-semibold text-[#191c1d]"
                  >
                    <option value="">Select Vehicle</option>
                    {sortedVehicles.map(v => (
                      <option key={v.id} value={v.id}>{v.name} ({v.capacity_seats} seats)</option>
                    ))}
                  </select>
                </div>

                {/* Route */}
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-[#3f4945] mb-2">2. Route *</label>
                  <select
                    value={templateRouteId}
                    onChange={(e) => handleTemplateRouteChange(e.target.value)}
                    required
                    className="w-full border border-[#bfc9c4] bg-[#f8fafb] rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-[#00affe]/50 text-sm font-semibold text-[#191c1d]"
                  >
                    <option value="">Select Route</option>
                    {allRoutes.map(r => (
                      <option key={r.id} value={r.id}>{r.origin?.name} → {r.destination?.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Per-station Arrival Times */}
              {templateStationTimes.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-[#00affe] text-[20px]">schedule</span>
                    <p className="text-xs font-bold uppercase tracking-wider text-[#00342b]">
                      3. Station Arrival Times *
                    </p>
                  </div>
                  <div className="bg-[#f8fafb] rounded-2xl border border-[#bfc9c4]/30 divide-y divide-[#bfc9c4]/20 overflow-hidden">
                    {templateStationTimes.map((st, idx) => {
                      const isOrigin = idx === 0
                      const isDest = idx === templateStationTimes.length - 1
                      return (
                        <div key={idx} className="flex items-center gap-3 px-4 py-3">
                          <span
                            className={`material-symbols-outlined text-[18px] shrink-0 ${
                              isOrigin
                                ? 'text-[#00342b]'
                                : isDest
                                ? 'text-[#00affe]'
                                : 'text-[#707975]'
                            }`}
                          >
                            {isOrigin
                              ? 'trip_origin'
                              : isDest
                              ? 'location_on'
                              : 'radio_button_unchecked'}
                          </span>
                          <span
                            className={`flex-1 text-sm font-semibold min-w-0 truncate ${
                              isOrigin || isDest ? 'text-[#191c1d]' : 'text-[#3f4945]'
                            }`}
                          >
                            {st.name}
                            {isOrigin && (
                              <span className="ml-2 text-[10px] font-bold uppercase tracking-wider text-[#00342b] bg-[#afefdd] px-2 py-0.5 rounded-full">
                                Origin
                              </span>
                            )}
                            {isDest && (
                              <span className="ml-2 text-[10px] font-bold uppercase tracking-wider text-[#006493] bg-[#cae6ff] px-2 py-0.5 rounded-full">
                                Destination
                              </span>
                            )}
                            {!isOrigin && !isDest && (
                              <span className="ml-1.5 text-[10px] font-semibold text-[#707975]">(Optional)</span>
                            )}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <input
                              type="time"
                              required={isOrigin || isDest}
                              value={st.time}
                              onChange={(e) => handleTemplateStationTimeChange(idx, e.target.value)}
                              aria-label={`Arrival time at ${st.name}`}
                              className="border border-[#bfc9c4] bg-white rounded-xl px-3 py-2 text-sm font-mono font-bold text-[#191c1d] outline-none focus:ring-2 focus:ring-[#00affe]/50 focus:border-[#00affe] transition-all w-36 shrink-0"
                            />
                            {!isOrigin && !isDest && st.time && (
                              <button
                                type="button"
                                onClick={() => handleTemplateStationTimeChange(idx, '')}
                                title="Clear time (hide stop in between)"
                                aria-label={`Clear time for ${st.name}`}
                                className="p-1.5 rounded-lg text-[#707975] hover:text-red-600 hover:bg-red-50 transition"
                              >
                                <span className="material-symbols-outlined text-[16px]">close</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Operating Days Selector */}
              <div className="p-4 bg-[#f8fafb] rounded-2xl border border-[#bfc9c4]/30 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <label className="text-xs font-bold uppercase tracking-wider text-[#00342b]">
                    4. Operating Days of Week *
                  </label>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedDays([1, 2, 3, 4, 5, 6, 0])}
                      className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-white border border-[#bfc9c4] text-[#00342b] hover:bg-[#e6e8e9]"
                    >
                      Everyday
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedDays([1, 2, 3, 4, 5])}
                      className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-white border border-[#bfc9c4] text-[#00342b] hover:bg-[#e6e8e9]"
                    >
                      Weekdays (M-F)
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedDays([6, 0])}
                      className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-white border border-[#bfc9c4] text-[#00342b] hover:bg-[#e6e8e9]"
                    >
                      Weekends
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-4 sm:grid-cols-7 gap-2 pt-1">
                  {DAYS_MAP.map((d) => {
                    const isSelected = selectedDays.includes(d.id)
                    return (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => toggleDay(d.id)}
                        className={`p-2.5 rounded-xl text-xs font-bold border transition-all text-center flex flex-col items-center gap-1 ${
                          isSelected
                            ? 'bg-[#00342b] text-white border-[#00342b] shadow-xs'
                            : 'bg-white text-[#707975] border-[#bfc9c4]/50 hover:bg-gray-50'
                        }`}
                      >
                        <span>{d.label}</span>
                        <span className="material-symbols-outlined text-[14px]">
                          {isSelected ? 'check_circle' : 'circle'}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Base Fare & Total Seats */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-[#3f4945] mb-2">5. Base Fare (₹) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={templateBaseFare}
                    onChange={(e) => setTemplateBaseFare(parseFloat(e.target.value) || 0)}
                    required
                    className="w-full border border-[#bfc9c4] bg-[#f8fafb] rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-[#00affe]/50 text-sm font-semibold text-[#191c1d]"
                    placeholder="120.00"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-[#3f4945] mb-2">6. Bookable Seats *</label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={templateTotalSeats}
                    onChange={(e) => setTemplateTotalSeats(parseInt(e.target.value) || 1)}
                    required
                    className="w-full border border-[#bfc9c4] bg-[#f8fafb] rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-[#00affe]/50 text-sm font-semibold text-[#191c1d]"
                    placeholder="32"
                  />
                </div>
              </div>

              {/* Default Assigned Driver */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-[#3f4945] mb-2">
                  7. Default Assigned Driver (Optional)
                </label>
                <select
                  value={templateDriverId}
                  onChange={(e) => setTemplateDriverId(e.target.value)}
                  className="w-full border border-[#bfc9c4] bg-[#f8fafb] rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-[#00affe]/50 text-sm font-semibold text-[#191c1d]"
                >
                  <option value="">Unassigned</option>
                  {activeDrivers.map(d => {
                    const isSuspended = d.verification_status === 'suspended'
                    return (
                      <option key={d.id} value={d.id} disabled={isSuspended}>
                        {d.name}{d.phone_number ? ` (${d.phone_number})` : ''}{isSuspended ? ' (Suspended)' : d.verification_status === 'verified' ? ' • Verified' : ''}
                      </option>
                    )
                  })}
                </select>
                <p className="text-[11px] text-[#707975] mt-1">
                  The selected driver will automatically be assigned to all 14-day rolling departures generated from this template.
                </p>
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t border-[#bfc9c4]/20">
                <button
                  type="button"
                  onClick={() => setShowTemplateModal(false)}
                  className="px-6 py-3 rounded-xl border border-[#bfc9c4] text-sm font-semibold text-[#3f4945] hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    loading ||
                    templateStationTimes.length < 2 ||
                    templateStationTimes.some((s) => !s.time)
                  }
                  className="bg-gradient-to-r from-[#00342b] to-[#004d40] text-white px-8 py-3 rounded-xl font-bold hover:shadow-lg transition disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-2"
                >
                  <span className={`material-symbols-outlined text-[18px] ${loading ? 'animate-spin' : ''}`}>
                    {loading ? 'progress_activity' : 'autorenew'}
                  </span>
                  {loading ? 'Saving & Materializing...' : 'Save & Materialize Runs'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 2: PAUSE RUN & BROADCAST ALERT MODAL */}
      {/* ========================================================================= */}
      {selectedScheduleToPause && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-xl w-full p-6 md:p-8 shadow-2xl border border-white/60 space-y-6 my-8 animate-scaleUp">
            <div className="flex items-start justify-between border-b border-[#bfc9c4]/20 pb-4">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-amber-800 bg-amber-100 border border-amber-300 px-3 py-1 rounded-full flex items-center gap-1 w-fit">
                  <span className="material-symbols-outlined text-[14px]">warning</span>
                  Service Suspension Notice
                </span>
                <h3 className="text-2xl font-bold text-[#00342b] mt-2">Pause Departure Run</h3>
                <p className="text-xs text-[#3f4945] mt-1">
                  {(() => {
                    const dateInfo = formatScheduleDateInfo(selectedScheduleToPause.departure_time, resolvedTodayIst, tomorrowIstStr)
                    const datePart = dateInfo
                      ? ` • ${dateInfo.dateLabel}${dateInfo.relativeLabel ? ` (${dateInfo.relativeLabel})` : ''}`
                      : ''
                    return `Target: ${selectedScheduleToPause.vehicles?.name} • ${selectedScheduleToPause.routes?.origin?.name} → ${selectedScheduleToPause.routes?.destination?.name}${datePart}`
                  })()}
                </p>
              </div>
              <button
                onClick={() => setSelectedScheduleToPause(null)}
                className="p-1.5 rounded-full hover:bg-gray-100 text-[#707975] hover:text-[#191c1d] transition"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <div className="space-y-5">
              {/* Preset Reason Selector */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-[#3f4945] mb-2">
                  1. Reason for Suspension *
                </label>
                <select
                  value={selectedPauseReasonPreset}
                  onChange={(e) => setSelectedPauseReasonPreset(e.target.value)}
                  className="w-full border border-[#bfc9c4] bg-[#f8fafb] rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-amber-500/50 text-sm font-semibold text-[#191c1d]"
                >
                  {PRESET_REASONS.map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              </div>

              {/* Custom Details */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-[#3f4945] mb-2">
                  2. Operational Details / Explanation (Optional)
                </label>
                <textarea
                  rows={2}
                  value={customPauseReasonText}
                  onChange={(e) => setCustomPauseReasonText(e.target.value)}
                  placeholder="e.g., Heavy monsoon rainfall caused waterlogging near Dwarbond. Road impassable by bus."
                  className="w-full border border-[#bfc9c4] bg-[#f8fafb] rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-amber-500/50 text-sm text-[#191c1d]"
                />
              </div>

              {/* Broadcast Alert Toggle */}
              <div className="p-4 bg-amber-50 rounded-2xl border border-amber-200/80 space-y-3">
                <label className="flex items-center gap-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={broadcastAlertToHomepage}
                    onChange={(e) => setBroadcastAlertToHomepage(e.target.checked)}
                    className="w-4 h-4 text-amber-600 rounded border-gray-300 focus:ring-amber-500"
                  />
                  <div className="text-xs font-bold text-amber-950">
                    Broadcast alert to passengers on Homepage & Search results
                  </div>
                </label>

                {broadcastAlertToHomepage && (
                  <div className="space-y-2 pt-2 border-t border-amber-200/60">
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-amber-900">
                      Live Passenger Alert Preview:
                    </label>
                    <div className="p-3.5 bg-white rounded-xl border border-amber-300 shadow-xs space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-amber-600 text-white">
                          SERVICE ADVISORY
                        </span>
                        <span className="text-[11px] font-bold text-[#00342b]">
                          {selectedScheduleToPause.routes?.origin?.name} ↔ {selectedScheduleToPause.routes?.destination?.name}
                        </span>
                      </div>
                      <p className="text-xs text-[#3f4945]">
                        {customPauseReasonText.trim()
                          ? `${selectedPauseReasonPreset}: ${customPauseReasonText.trim()}`
                          : selectedPauseReasonPreset}
                      </p>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t border-[#bfc9c4]/20">
                <button
                  type="button"
                  onClick={() => setSelectedScheduleToPause(null)}
                  className="px-6 py-3 rounded-xl border border-[#bfc9c4] text-sm font-semibold text-[#3f4945] hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handlePauseScheduleConfirm}
                  disabled={loading}
                  className="bg-amber-600 hover:bg-amber-700 text-white px-8 py-3 rounded-xl font-bold shadow-md transition disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-2"
                >
                  <span className={`material-symbols-outlined text-[18px] ${loading ? 'animate-spin' : ''}`}>
                    {loading ? 'progress_activity' : 'pause_circle'}
                  </span>
                  {loading ? 'Pausing...' : 'Confirm Pause & Broadcast'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {deleteAllModalMode && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-all-schedules-title"
        >
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 md:p-8 shadow-2xl border border-white/60 space-y-5 my-8 animate-scaleUp">
            <div className="flex items-start justify-between border-b border-[#bfc9c4]/20 pb-4">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-red-700 bg-red-100 border border-red-200 px-3 py-1 rounded-full inline-flex items-center gap-1">
                  <span className="material-symbols-outlined text-[14px]">warning</span>
                  Bulk Delete
                </span>
                <h3 id="delete-all-schedules-title" className="text-2xl font-bold text-[#00342b] mt-2">
                  {deleteAllModalMode === 'runs'
                    ? 'Delete All Scheduled Departures?'
                    : 'Delete All Recurring Templates?'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDeleteAllModalMode(null)}
                disabled={loading}
                className="p-1.5 rounded-full hover:bg-gray-100 text-[#707975] hover:text-[#191c1d] transition disabled:opacity-50"
                aria-label="Close confirmation dialog"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <p className="text-sm text-[#3f4945] leading-relaxed">
              {deleteAllModalMode === 'runs'
                ? 'This will remove all active scheduled departures across your fleet and deactivate any active schedule broadcast alerts.'
                : `This will remove all ${templates.length} recurring schedule template${templates.length === 1 ? '' : 's'} so no future runs will be auto-generated.`}
            </p>

            {deleteAllModalMode === 'runs' && templates.length > 0 && (
              <label className="flex items-start gap-3 p-4 bg-red-50/70 rounded-2xl border border-red-200/80 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={deleteAllIncludeRelated}
                  onChange={(e) => setDeleteAllIncludeRelated(e.target.checked)}
                  disabled={loading}
                  className="mt-0.5 w-4 h-4 text-red-600 rounded border-gray-300 focus:ring-red-500"
                />
                <div className="text-xs text-red-950 space-y-0.5">
                  <div className="font-bold">
                    Also delete all {templates.length} recurring template{templates.length === 1 ? '' : 's'}
                  </div>
                  <div className="text-red-800">
                    If unchecked, active recurring templates will regenerate upcoming runs nightly.
                  </div>
                </div>
              </label>
            )}

            {deleteAllModalMode === 'templates' && schedules.length > 0 && (
              <label className="flex items-start gap-3 p-4 bg-red-50/70 rounded-2xl border border-red-200/80 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={deleteAllIncludeRelated}
                  onChange={(e) => setDeleteAllIncludeRelated(e.target.checked)}
                  disabled={loading}
                  className="mt-0.5 w-4 h-4 text-red-600 rounded border-gray-300 focus:ring-red-500"
                />
                <div className="text-xs text-red-950 space-y-0.5">
                  <div className="font-bold">
                    Also delete all scheduled departures across your fleet
                  </div>
                  <div className="text-red-800">
                    Clears already materialized departure runs and deactivates their active broadcasts.
                  </div>
                </div>
              </label>
            )}

            <div className="flex justify-end gap-3 pt-4 border-t border-[#bfc9c4]/20">
              <button
                type="button"
                onClick={() => setDeleteAllModalMode(null)}
                disabled={loading}
                className="px-6 py-2.5 rounded-xl border border-[#bfc9c4] text-sm font-semibold text-[#3f4945] hover:bg-gray-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteAll}
                disabled={loading}
                className="bg-red-600 hover:bg-red-700 text-white px-6 py-2.5 rounded-xl text-sm font-bold shadow-md transition disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-2"
              >
                <span className={`material-symbols-outlined text-[18px] ${loading ? 'animate-spin' : ''}`}>
                  {loading ? 'progress_activity' : 'delete_sweep'}
                </span>
                {loading ? 'Deleting...' : 'Delete All'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showAddLocationModal && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-destination-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !loading) setShowAddLocationModal(false)
          }}
        >
          <form
            onSubmit={handleAddLocationSubmit}
            className="bg-white rounded-3xl max-w-md w-full p-6 md:p-8 shadow-2xl border border-white/60 space-y-5 my-8 animate-scaleUp"
          >
            <div className="flex items-start justify-between border-b border-[#bfc9c4]/20 pb-4">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-[#004d40] bg-[#e2f1ec] border border-[#004d40]/20 px-3 py-1 rounded-full inline-flex items-center gap-1">
                  <span className="material-symbols-outlined text-[14px]">add_location_alt</span>
                  New Destination
                </span>
                <h3 id="add-destination-title" className="text-xl font-bold text-[#00342b] mt-2">
                  Add Destination / Location
                </h3>
                <p className="text-xs text-[#3f4945] mt-1">
                  Immediately available in route builders and passenger search dropdowns.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddLocationModal(false)}
                disabled={loading}
                aria-label="Close add destination dialog"
                className="p-1.5 rounded-full hover:bg-gray-100 text-[#707975] hover:text-[#191c1d] transition disabled:opacity-50"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            {addLocationError && (
              <div
                role="alert"
                className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs font-bold text-red-800 flex items-start gap-2"
              >
                <span className="material-symbols-outlined text-[16px] shrink-0">error</span>
                <span>{addLocationError}</span>
              </div>
            )}

            <div className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="new-location-name" className="block text-xs font-bold uppercase tracking-wider text-[#3f4945]">
                  Destination Name *
                </label>
                <input
                  id="new-location-name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={100}
                  value={newLocationName}
                  onChange={(e) => setNewLocationName(e.target.value)}
                  placeholder="e.g., Badarpur, Hailakandi, Guwahati"
                  className="w-full border border-[#bfc9c4] bg-[#f8fafb] rounded-xl px-4 py-3 text-sm font-semibold text-[#191c1d] outline-none focus:ring-2 focus:ring-[#00affe]/50 focus:border-[#00affe]"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="new-location-desc" className="block text-xs font-bold uppercase tracking-wider text-[#3f4945]">
                  Landmark / Description (Optional)
                </label>
                <input
                  id="new-location-desc"
                  type="text"
                  maxLength={200}
                  value={newLocationDesc}
                  onChange={(e) => setNewLocationDesc(e.target.value)}
                  placeholder="e.g., Main Bus Stand / ISBT"
                  className="w-full border border-[#bfc9c4] bg-[#f8fafb] rounded-xl px-4 py-3 text-sm text-[#191c1d] outline-none focus:ring-2 focus:ring-[#00affe]/50 focus:border-[#00affe]"
                />
              </div>

              {availableLocations.length > 0 && (
                <div className="pt-2 border-t border-[#bfc9c4]/20 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#707975]">
                      Existing Destinations ({availableLocations.length})
                    </div>
                    {ownedLocations.length > 0 && (
                      <span className="text-[10px] font-semibold text-[#004d40]">
                        × removes destinations you added
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                    {availableLocations.map((loc) => {
                      const canDelete = ownedLocationIdSet.has(loc.id)
                      if (canDelete) {
                        return (
                          <span
                            key={loc.id}
                            className="inline-flex items-center gap-1 pl-2.5 pr-1 py-0.5 rounded-full text-[11px] font-semibold bg-[#f0f9f6] text-[#00342b] border border-[#004d40]/25"
                          >
                            <span>{loc.name}</span>
                            <button
                              type="button"
                              disabled={loading}
                              onClick={() => {
                                setDeleteLocationError(null)
                                setLocationToDelete({ id: loc.id, name: loc.name })
                              }}
                              aria-label={`Remove destination ${loc.name}`}
                              title="Remove destination you created"
                              className="w-4 h-4 rounded-full inline-flex items-center justify-center text-red-600 hover:bg-red-100 hover:text-red-700 transition disabled:opacity-50"
                            >
                              <span className="material-symbols-outlined text-[12px]">close</span>
                            </button>
                          </span>
                        )
                      }
                      return (
                        <span
                          key={loc.id}
                          className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#f2f4f5] text-[#3f4945] border border-[#bfc9c4]/30"
                        >
                          {loc.name}
                        </span>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-3 pt-4 border-t border-[#bfc9c4]/20">
              <button
                type="button"
                onClick={() => setShowAddLocationModal(false)}
                disabled={loading}
                className="px-5 py-2.5 rounded-xl border border-[#bfc9c4] text-sm font-semibold text-[#3f4945] hover:bg-gray-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loading || newLocationName.trim().length < 2}
                className="bg-[#00342b] hover:bg-[#065043] text-white px-6 py-2.5 rounded-xl text-sm font-bold shadow-md transition disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-2"
              >
                <span className={`material-symbols-outlined text-[18px] ${loading ? 'animate-spin' : ''}`}>
                  {loading ? 'progress_activity' : 'add_location_alt'}
                </span>
                {loading ? 'Adding...' : 'Add Destination'}
              </button>
            </div>
          </form>
        </div>
      )}

      {editTimesTarget && (
        <div
          className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-times-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !loading) {
              setEditTimesTarget(null)
              setEditTimesError(null)
            }
          }}
        >
          <form
            onSubmit={handleSaveEditTimes}
            className="bg-white rounded-3xl max-w-lg w-full p-6 md:p-8 shadow-2xl border border-white/60 space-y-5 my-8 animate-scaleUp"
          >
            <div className="flex items-start justify-between border-b border-[#bfc9c4]/20 pb-4">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-[#006493] bg-[#e6f5ff] border border-[#00affe]/30 px-3 py-1 rounded-full inline-flex items-center gap-1">
                  <span className="material-symbols-outlined text-[14px]">schedule</span>
                  {editTimesTarget.templateId ? 'Edit Template Times' : 'Edit Schedule Times'}
                </span>
                <h3 id="edit-times-title" className="text-xl font-bold text-[#00342b] mt-2">
                  {editTimesTarget.vehicleName}
                </h3>
                <p className="text-xs font-semibold text-[#3f4945] mt-0.5">
                  {editTimesTarget.routeLabel} (IST)
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditTimesTarget(null)
                  setEditTimesError(null)
                }}
                disabled={loading}
                aria-label="Close edit times dialog"
                className="p-1.5 rounded-full hover:bg-gray-100 text-[#707975] hover:text-[#191c1d] transition disabled:opacity-50"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            {editTimesError && (
              <div
                role="alert"
                className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs font-bold text-red-800 flex items-start gap-2"
              >
                <span className="material-symbols-outlined text-[16px] shrink-0">error</span>
                <span>{editTimesError}</span>
              </div>
            )}

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold uppercase tracking-wider text-[#3f4945]">
                  Station Times
                </p>
                {(() => {
                  const info = computeDurationInfo(editTimesTarget.stationTimes)
                  if (!info) return null
                  return (
                    <span className="text-[11px] font-bold text-[#004d40] bg-[#e2f1ec] px-2.5 py-0.5 rounded-full">
                      Duration: {info.mins} min{info.overnight ? ' (+1 day)' : ''}
                    </span>
                  )
                })()}
              </div>

              <div className="bg-[#f8fafb] rounded-2xl border border-[#bfc9c4]/30 divide-y divide-[#bfc9c4]/20 overflow-hidden max-h-72 overflow-y-auto">
                {editTimesTarget.stationTimes.map((st, idx) => {
                  const isFirst = idx === 0
                  const isLast = idx === editTimesTarget.stationTimes.length - 1
                  return (
                    <div key={`${st.stop_order}-${idx}`} className="flex items-center gap-3 px-4 py-3">
                      <span
                        className={`material-symbols-outlined text-[18px] shrink-0 ${
                          isFirst ? 'text-[#00342b]' : isLast ? 'text-[#00affe]' : 'text-[#707975]'
                        }`}
                      >
                        {isFirst ? 'trip_origin' : isLast ? 'location_on' : 'radio_button_unchecked'}
                      </span>
                      <span className={`flex-1 text-sm min-w-0 truncate ${isFirst || isLast ? 'font-bold text-[#191c1d]' : 'font-semibold text-[#3f4945]'}`}>
                        {st.name}
                        {isFirst && (
                          <span className="ml-1.5 text-[10px] font-bold uppercase text-[#00342b] bg-[#afefdd] px-1.5 py-0.5 rounded-full">
                            Origin
                          </span>
                        )}
                        {isLast && (
                          <span className="ml-1.5 text-[10px] font-bold uppercase text-[#006493] bg-[#cae6ff] px-1.5 py-0.5 rounded-full">
                            Destination
                          </span>
                        )}
                        {!isFirst && !isLast && (
                          <span className="ml-1.5 text-[10px] font-semibold text-[#707975]">(Optional)</span>
                        )}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <input
                          type="time"
                          required={isFirst || isLast}
                          value={st.time}
                          onChange={(e) => {
                            const nextVal = e.target.value
                            setEditTimesTarget((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    stationTimes: prev.stationTimes.map((item, i) =>
                                      i === idx ? { ...item, time: nextVal } : item
                                    ),
                                  }
                                : prev
                            )
                          }}
                          className="border border-[#bfc9c4] bg-white rounded-xl px-3 py-2 text-sm font-mono font-bold text-[#191c1d] outline-none focus:ring-2 focus:ring-[#00affe]/50 focus:border-[#00affe] w-36 shrink-0"
                        />
                        {!isFirst && !isLast && st.time && (
                          <button
                            type="button"
                            onClick={() =>
                              setEditTimesTarget((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      stationTimes: prev.stationTimes.map((item, i) =>
                                        i === idx ? { ...item, time: '' } : item
                                      ),
                                    }
                                  : prev
                              )
                            }
                            title="Clear time (hide stop in between)"
                            aria-label={`Clear time for ${st.name}`}
                            className="p-1.5 rounded-lg text-[#707975] hover:text-red-600 hover:bg-red-50 transition"
                          >
                            <span className="material-symbols-outlined text-[16px]">close</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>

              {editTimesTarget.templateId ? (
                <p className="text-xs text-[#004d40] bg-[#f0f9f6] border border-[#004d40]/20 rounded-xl px-3.5 py-2.5 flex items-start gap-2">
                  <span className="material-symbols-outlined text-[16px] shrink-0 mt-0.5">sync</span>
                  <span>
                    Saving will update this recurring template and automatically update all already scheduled upcoming runs for it.
                  </span>
                </p>
              ) : editTimesTarget.hasTemplateSeries ? (
                <label className="flex items-start gap-2.5 p-3 rounded-xl bg-[#f0f9f6] border border-[#004d40]/20 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editTimesTarget.applyToSeries}
                    onChange={(e) =>
                      setEditTimesTarget((prev) =>
                        prev ? { ...prev, applyToSeries: e.target.checked } : prev
                      )
                    }
                    className="mt-0.5 accent-[#00342b] w-4 h-4 rounded"
                  />
                  <span className="text-xs text-[#00342b] font-semibold leading-relaxed">
                    Also update the recurring template and all already scheduled upcoming runs for this bus
                  </span>
                </label>
              ) : (
                <p className="text-xs text-[#707975]">
                  Updates departure, arrival, and station arrival times for this scheduled run.
                </p>
              )}
            </div>

            <div className="flex justify-end gap-3 pt-4 border-t border-[#bfc9c4]/20">
              <button
                type="button"
                onClick={() => {
                  setEditTimesTarget(null)
                  setEditTimesError(null)
                }}
                disabled={loading}
                className="px-5 py-2.5 rounded-xl border border-[#bfc9c4] text-sm font-semibold text-[#3f4945] hover:bg-gray-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  loading ||
                  !editTimesTarget.stationTimes[0]?.time ||
                  !editTimesTarget.stationTimes[editTimesTarget.stationTimes.length - 1]?.time
                }
                className="bg-[#00342b] hover:bg-[#065043] text-white px-6 py-2.5 rounded-xl text-sm font-bold shadow-md transition disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-2"
              >
                <span className={`material-symbols-outlined text-[18px] ${loading ? 'animate-spin' : ''}`}>
                  {loading ? 'progress_activity' : 'save'}
                </span>
                {loading ? 'Updating...' : 'Save Times'}
              </button>
            </div>
          </form>
        </div>
      )}

      {changeBusTarget && (() => {
        const replacementOptions = sortedVehicles.filter(
          (v) => v.id !== changeBusTarget.currentVehicleId
        )
        const selectedReplacement = replacementOptions.find(
          (v) => v.id === changeBusTarget.newVehicleId
        )
        return (
          <div
            className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
            role="dialog"
            aria-modal="true"
            aria-labelledby="change-bus-title"
            onClick={(e) => {
              if (e.target === e.currentTarget && !loading) {
                setChangeBusTarget(null)
                setChangeBusError(null)
              }
            }}
          >
            <form
              onSubmit={handleSaveChangeBus}
              className="bg-white rounded-3xl max-w-lg w-full p-6 md:p-8 shadow-2xl border border-white/60 space-y-5 my-8 animate-scaleUp"
            >
              <div className="flex items-start justify-between border-b border-[#bfc9c4]/20 pb-4">
                <div>
                  <span className="text-xs font-bold uppercase tracking-wider text-[#00342b] bg-[#e2f1ec] border border-[#004d40]/20 px-3 py-1 rounded-full inline-flex items-center gap-1">
                    <span className="material-symbols-outlined text-[14px]">swap_horiz</span>
                    Change Bus for Schedule
                  </span>
                  <h3 id="change-bus-title" className="text-xl font-bold text-[#00342b] mt-2">
                    {changeBusTarget.routeLabel}
                  </h3>
                  <p className="text-xs font-semibold text-[#3f4945] mt-0.5">
                    {changeBusTarget.departureLabel} • {changeBusTarget.bookedSeats} booked{' '}
                    {changeBusTarget.bookedSeats === 1 ? 'seat' : 'seats'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setChangeBusTarget(null)
                    setChangeBusError(null)
                  }}
                  disabled={loading}
                  aria-label="Close change bus dialog"
                  className="p-1.5 rounded-full hover:bg-gray-100 text-[#707975] hover:text-[#191c1d] transition disabled:opacity-50"
                >
                  <span className="material-symbols-outlined">close</span>
                </button>
              </div>

              {changeBusError && (
                <div
                  role="alert"
                  className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs font-bold text-red-800 flex items-start gap-2"
                >
                  <span className="material-symbols-outlined text-[16px] shrink-0">error</span>
                  <span>{changeBusError}</span>
                </div>
              )}

              {/* Current Bus */}
              <div className="p-3.5 rounded-xl bg-[#f8fafb] border border-[#bfc9c4]/40 flex items-center justify-between gap-3">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#707975]">
                    Current Bus
                  </div>
                  <div className="text-sm font-bold text-[#00342b]">
                    {changeBusTarget.currentVehicleName}
                  </div>
                  <div className="text-xs font-mono text-[#3f4945]">
                    {changeBusTarget.currentVehicleReg || 'No reg number'}
                  </div>
                </div>
                <span className="material-symbols-outlined text-[#006493] text-[24px]">
                  directions_bus
                </span>
              </div>

              {/* Select Replacement Bus */}
              <div className="space-y-1.5">
                <label htmlFor="change-bus-select" className="text-xs font-bold uppercase tracking-wider text-[#3f4945]">
                  New Replacement Bus *
                </label>
                {replacementOptions.length === 0 ? (
                  <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-3 font-semibold">
                    You have no other buses in your fleet to switch to. Add another bus first.
                  </p>
                ) : (
                  <select
                    id="change-bus-select"
                    required
                    value={changeBusTarget.newVehicleId}
                    onChange={(e) =>
                      setChangeBusTarget((prev) =>
                        prev ? { ...prev, newVehicleId: e.target.value } : null
                      )
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#bfc9c4] bg-[#f8fafb] text-sm font-semibold text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
                  >
                    <option value="">-- Select a bus --</option>
                    {replacementOptions.map((v) => {
                      const tooSmall = (v.capacity_seats || 0) < changeBusTarget.bookedSeats
                      return (
                        <option key={v.id} value={v.id} disabled={tooSmall}>
                          {v.name} ({v.registration_number || 'No reg no.'}) — {v.capacity_seats} seats
                          {v.is_active === false ? ' • Inactive' : ''}
                          {tooSmall ? ` • Too small (${changeBusTarget.bookedSeats} booked)` : ''}
                        </option>
                      )
                    })}
                  </select>
                )}
              </div>

              {/* Preview of New Bus Details sent to passengers */}
              {selectedReplacement && (
                <div className="p-3.5 rounded-xl bg-[#e6f5ff] border border-[#00affe]/40 space-y-1">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#006493]">
                    New Bus Details Sent to Passengers
                  </div>
                  <div className="text-sm font-extrabold text-[#00342b]">
                    {selectedReplacement.name}
                  </div>
                  <div className="text-xs font-mono font-bold text-[#006493]">
                    Bus No: {selectedReplacement.registration_number || 'Not listed'} •{' '}
                    {selectedReplacement.capacity_seats} seats
                  </div>
                </div>
              )}

              {/* Optional Reason */}
              <div className="space-y-1.5">
                <label htmlFor="change-bus-reason" className="text-xs font-bold uppercase tracking-wider text-[#3f4945]">
                  Reason for Change <span className="font-normal normal-case text-[#707975]">(Optional)</span>
                </label>
                <input
                  id="change-bus-reason"
                  type="text"
                  maxLength={200}
                  value={changeBusTarget.reason}
                  onChange={(e) =>
                    setChangeBusTarget((prev) =>
                      prev ? { ...prev, reason: e.target.value } : null
                    )
                  }
                  placeholder="e.g., Scheduled maintenance, mechanical issue, bus upgrade"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#bfc9c4] bg-[#f8fafb] text-sm font-medium text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
                />
              </div>

              {/* Passenger Notification Notice */}
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                <span className="material-symbols-outlined text-[16px] text-amber-700 shrink-0 mt-0.5">
                  notifications_active
                </span>
                <span>
                  Every passenger with an active ticket (<strong>pending</strong> or{' '}
                  <strong>approved</strong>) for this schedule will be notified automatically with the{' '}
                  <strong>new bus name and number</strong>.
                </span>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[#bfc9c4]/20">
                <button
                  type="button"
                  onClick={() => {
                    setChangeBusTarget(null)
                    setChangeBusError(null)
                  }}
                  disabled={loading}
                  className="px-4 py-2.5 rounded-xl border border-[#bfc9c4]/60 text-[#3f4945] text-sm font-bold hover:bg-gray-50 transition disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading || !changeBusTarget.newVehicleId || replacementOptions.length === 0}
                  className="bg-[#00342b] hover:bg-[#065043] text-white px-5 py-2.5 rounded-xl text-sm font-bold shadow-md transition disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-2"
                >
                  <span className={`material-symbols-outlined text-[18px] ${loading ? 'animate-spin' : ''}`}>
                    {loading ? 'progress_activity' : 'swap_horiz'}
                  </span>
                  {loading ? 'Updating...' : 'Change Bus & Notify Passengers'}
                </button>
              </div>
            </form>
          </div>
        )
      })()}

      {driverToDelete && (
        <div
          className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-driver-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !loading) {
              setDriverToDelete(null)
              setDeleteDriverError(null)
            }
          }}
        >
          <div className="bg-white rounded-3xl max-w-md w-full p-6 md:p-8 shadow-2xl border border-white/60 space-y-5 my-8 animate-scaleUp">
            <div className="flex items-start justify-between border-b border-[#bfc9c4]/20 pb-4">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-red-700 bg-red-100 border border-red-200 px-3 py-1 rounded-full inline-flex items-center gap-1">
                  <span className="material-symbols-outlined text-[14px]">warning</span>
                  Remove Driver
                </span>
                <h3 id="delete-driver-title" className="text-xl font-bold text-[#00342b] mt-2">
                  Remove this driver?
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDriverToDelete(null)
                  setDeleteDriverError(null)
                }}
                disabled={loading}
                aria-label="Close remove driver dialog"
                className="p-1.5 rounded-full hover:bg-gray-100 text-[#707975] hover:text-[#191c1d] transition disabled:opacity-50"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            {deleteDriverError && (
              <div
                role="alert"
                className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs font-bold text-red-800 flex items-start gap-2"
              >
                <span className="material-symbols-outlined text-[16px] shrink-0">error</span>
                <span>{deleteDriverError}</span>
              </div>
            )}

            <div className="space-y-2 text-sm text-[#3f4945]">
              <div className="bg-[#f2f4f5] px-3.5 py-2.5 rounded-xl">
                <p className="font-bold text-[#00342b]">{driverToDelete.name}</p>
                {(driverToDelete.phone_number || driverToDelete.email) && (
                  <p className="text-xs text-[#707975] mt-0.5">
                    {driverToDelete.phone_number || driverToDelete.email}
                  </p>
                )}
              </div>
              <p className="leading-relaxed">
                This unassigns the driver from your buses, recurring templates, and upcoming departures, and revokes their driver portal access. Drivers with an active trip in transit cannot be removed until the trip ends.
              </p>
            </div>

            <div className="flex justify-end gap-3 pt-4 border-t border-[#bfc9c4]/20">
              <button
                type="button"
                onClick={() => {
                  setDriverToDelete(null)
                  setDeleteDriverError(null)
                }}
                disabled={loading}
                className="px-5 py-2.5 rounded-xl border border-[#bfc9c4] text-sm font-semibold text-[#3f4945] hover:bg-gray-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteDriver}
                disabled={loading}
                className="bg-red-600 hover:bg-red-700 text-white px-6 py-2.5 rounded-xl text-sm font-bold shadow-md transition disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-2"
              >
                <span className={`material-symbols-outlined text-[18px] ${loading ? 'animate-spin' : ''}`}>
                  {loading ? 'progress_activity' : 'person_remove'}
                </span>
                {loading ? 'Removing...' : 'Remove Driver'}
              </button>
            </div>
          </div>
        </div>
      )}

      {locationToDelete && (
        <div
          className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-destination-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !loading) {
              setLocationToDelete(null)
              setDeleteLocationError(null)
            }
          }}
        >
          <div className="bg-white rounded-3xl max-w-md w-full p-6 md:p-8 shadow-2xl border border-white/60 space-y-5 my-8 animate-scaleUp">
            <div className="flex items-start justify-between border-b border-[#bfc9c4]/20 pb-4">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-red-700 bg-red-100 border border-red-200 px-3 py-1 rounded-full inline-flex items-center gap-1">
                  <span className="material-symbols-outlined text-[14px]">warning</span>
                  Remove Destination
                </span>
                <h3 id="delete-destination-title" className="text-xl font-bold text-[#00342b] mt-2">
                  Remove this destination?
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setLocationToDelete(null)
                  setDeleteLocationError(null)
                }}
                disabled={loading}
                aria-label="Close remove destination dialog"
                className="p-1.5 rounded-full hover:bg-gray-100 text-[#707975] hover:text-[#191c1d] transition disabled:opacity-50"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            {deleteLocationError && (
              <div
                role="alert"
                className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs font-bold text-red-800 flex items-start gap-2"
              >
                <span className="material-symbols-outlined text-[16px] shrink-0">error</span>
                <span>{deleteLocationError}</span>
              </div>
            )}

            <div className="space-y-2 text-sm text-[#3f4945]">
              <p className="font-bold text-[#00342b] bg-[#f2f4f5] px-3.5 py-2.5 rounded-xl">
                {locationToDelete.name}
              </p>
              <p className="leading-relaxed">
                This removes the destination from route dropdowns and passenger search. You can only remove destinations that you created and that are not used by any active routes or route stops.
              </p>
            </div>

            <div className="flex justify-end gap-3 pt-4 border-t border-[#bfc9c4]/20">
              <button
                type="button"
                onClick={() => {
                  setLocationToDelete(null)
                  setDeleteLocationError(null)
                }}
                disabled={loading}
                className="px-5 py-2.5 rounded-xl border border-[#bfc9c4] text-sm font-semibold text-[#3f4945] hover:bg-gray-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteLocation}
                disabled={loading}
                className="bg-red-600 hover:bg-red-700 text-white px-6 py-2.5 rounded-xl text-sm font-bold shadow-md transition disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-2"
              >
                <span className={`material-symbols-outlined text-[18px] ${loading ? 'animate-spin' : ''}`}>
                  {loading ? 'progress_activity' : 'delete'}
                </span>
                {loading ? 'Removing...' : 'Remove Destination'}
              </button>
            </div>
          </div>
        </div>
      )}

      {routeToDelete && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-route-title"
        >
          <div className="bg-white rounded-3xl max-w-md w-full p-6 md:p-8 shadow-2xl border border-white/60 space-y-5 my-8 animate-scaleUp">
            <div className="flex items-start justify-between border-b border-[#bfc9c4]/20 pb-4">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-red-700 bg-red-100 border border-red-200 px-3 py-1 rounded-full inline-flex items-center gap-1">
                  <span className="material-symbols-outlined text-[14px]">warning</span>
                  Delete Route
                </span>
                <h3 id="delete-route-title" className="text-xl font-bold text-[#00342b] mt-2">
                  Delete this custom route?
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setRouteToDelete(null)}
                disabled={loading}
                aria-label="Close delete route dialog"
                className="p-1.5 rounded-full hover:bg-gray-100 text-[#707975] hover:text-[#191c1d] transition disabled:opacity-50"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <div className="space-y-2 text-sm text-[#3f4945]">
              <p className="font-bold text-[#00342b] bg-[#f2f4f5] px-3.5 py-2.5 rounded-xl">
                {routeToDelete.label}
              </p>
              <p className="leading-relaxed">
                This removes the route from your custom routes and deactivates any active broadcasts tied to it. Routes still used by active departures or recurring templates cannot be deleted until those schedules are removed.
              </p>
            </div>

            <div className="flex justify-end gap-3 pt-4 border-t border-[#bfc9c4]/20">
              <button
                type="button"
                onClick={() => setRouteToDelete(null)}
                disabled={loading}
                className="px-5 py-2.5 rounded-xl border border-[#bfc9c4] text-sm font-semibold text-[#3f4945] hover:bg-gray-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteRoute}
                disabled={loading}
                className="bg-red-600 hover:bg-red-700 text-white px-6 py-2.5 rounded-xl text-sm font-bold shadow-md transition disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-2"
              >
                <span className={`material-symbols-outlined text-[18px] ${loading ? 'animate-spin' : ''}`}>
                  {loading ? 'progress_activity' : 'delete'}
                </span>
                {loading ? 'Deleting...' : 'Delete Route'}
              </button>
            </div>
          </div>
        </div>
      )}

      {editingDetailsVehicle && (
        <EditVehicleModal
          vehicle={editingDetailsVehicle}
          onClose={() => setEditingDetailsVehicle(null)}
          onSaved={() => {
            setEditingDetailsVehicle(null)
            router.refresh()
          }}
        />
      )}

      {editingLayoutVehicle && (
        <SeatLayoutEditor
          vehicle={editingLayoutVehicle}
          onClose={() => setEditingLayoutVehicle(null)}
          onSaved={() => {
            setEditingLayoutVehicle(null)
            router.refresh()
          }}
        />
      )}

      {(loading || allottingVehicleId !== null) && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-[120] bg-[#00342b] text-white px-4 py-2.5 rounded-full shadow-2xl border border-[#00affe]/40 flex items-center gap-2 text-xs font-bold"
        >
          <span className="material-symbols-outlined animate-spin text-[18px] text-[#00affe]">
            progress_activity
          </span>
          <span>Processing request...</span>
        </div>
      )}
    </div>
  )
}
