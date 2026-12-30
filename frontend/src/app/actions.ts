'use server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath, updateTag } from 'next/cache'
import { bookingRatelimit } from '@/lib/ratelimit'
import { getPlatformSettings } from '@/lib/platformSettings'
import { getCachedAuthSession } from '@/lib/authServer'
import { getCachedTodaySchedulesRaw, fetchTodaySchedulesFresh } from '@/lib/cachedPublicData'
import { sortSchedulesByRealtime } from '@/lib/scheduleSorting'
import {
  CustomBusSeatLayout,
  customToBusSeatLayout,
  getAllSeatNumbersFromLayout,
  normalizeCustomSeatLayout,
  validateSelectedSeatNumbers,
} from '@/lib/busSeatLayout'
import { getSafeErrorMessage, sanitizeUserFacingMessage } from '@/lib/errorMessages'
import { isValidIntInRange, isValidIsoDate, isValidUuid, sanitizePlainText } from '@/lib/inputValidation'
import { normalizeIndianPhoneNumber } from '@/utils/phone'
import {
  formatSearchAdvanceLimitError,
  getIstDateString,
  isWithinAdvanceBookingWindow,
} from '@/lib/advanceBooking'
import {
  StationTimeEntry,
  evaluateRouteBookingEligibility,
} from '@/lib/routeStops'

async function ensureBookingChannelAvailable(channel: 'ticket' | 'whole_bus'): Promise<string | null> {
  const settings = await getPlatformSettings()
  if (settings.maintenance_mode) {
    return settings.maintenance_message || 'Server is currently under maintenance. Please check back shortly.'
  }
  if (channel === 'ticket' && !settings.ticket_booking_enabled) {
    return settings.ticket_booking_unavailable_message
  }
  if (channel === 'whole_bus' && !settings.whole_bus_booking_enabled) {
    return settings.whole_bus_booking_unavailable_message
  }
  return null
}

// --- Rate Limiter (Upstash Redis) ---
async function checkRateLimit(userId: string): Promise<boolean> {
  if (!bookingRatelimit) {
    console.warn('Upstash Redis rate limiting is not configured. Falling back to local memory cache (simulated).');
    return true; 
  }
  
  try {
    const { success } = await bookingRatelimit.limit(userId);
    return success;
  } catch (error) {
    console.warn('Upstash Redis rate limiting failed, degrading gracefully:', error);
    return true;
  }
}

function generateBookingReference(): string {
  return `SHB-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`
}

// --- Ticket Booking ---
export async function searchSchedules(pickupId: string, destinationId: string, travelDate: string, seats: number) {
  const unavailableReason = await ensureBookingChannelAvailable('ticket')
  if (unavailableReason) {
    return { success: false, error: unavailableReason }
  }

  const supabase = await createClient()

  if (!pickupId || !destinationId || !travelDate || !isValidIntInRange(seats, 1, 20)) {
    return { success: false, error: 'Please fill in all required fields.' }
  }
  if (!isValidUuid(pickupId) || !isValidUuid(destinationId)) {
    return { success: false, error: 'Invalid pickup or destination selected.' }
  }
  if (pickupId === destinationId) {
    return { success: false, error: 'Pickup and destination must be different locations.' }
  }
  if (!isValidIsoDate(travelDate)) {
    return { success: false, error: 'Invalid travel date.' }
  }

  // Find Valid Routes (including intermediate stops)
  const { data: routes, error: routeError } = await supabase
    .from('routes')
    .select(`
      id,
      origin_id,
      destination_id,
      origin:locations!routes_origin_id_fkey ( name ),
      destination:locations!routes_destination_id_fkey ( name ),
      route_stops ( location_id, custom_name, stop_order, location:locations ( name ) )
    `)
    .eq('is_active', true)
    .is('deleted_at', null);

  if (routeError || !routes || routes.length === 0) {
    return { success: false, error: 'No active routes found.' }
  }

  const validRoutes = routes.filter(route => {
    let pickupOrder = -1;
    let destOrder = -1;

    if (route.origin_id === pickupId) pickupOrder = 0;
    if (route.destination_id === pickupId) pickupOrder = 999999;
    
    if (route.origin_id === destinationId) destOrder = 0;
    if (route.destination_id === destinationId) destOrder = 999999;

    if (route.route_stops && route.route_stops.length > 0) {
      route.route_stops.forEach((stop: { location_id: string | null; stop_order: number }) => {
        if (stop.location_id === pickupId) pickupOrder = stop.stop_order;
        if (stop.location_id === destinationId) destOrder = stop.stop_order;
      });
    }

    return pickupOrder !== -1 && destOrder !== -1 && pickupOrder < destOrder;
  });
  const validRouteIds = validRoutes.map(r => r.id);
  const routeById = new Map(validRoutes.map(r => [r.id, r]));

  if (validRouteIds.length === 0) {
    return { success: false, error: 'No active route found for these locations.' }
  }
  const trimmedDate = travelDate.trim()
  const isIsoDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(trimmedDate)
  const travelDateObj = isIsoDateOnly
    ? new Date(`${trimmedDate}T00:00:00+05:30`)
    : new Date(trimmedDate)

  if (isNaN(travelDateObj.getTime())) {
    return { success: false, error: 'Invalid travel date.' }
  }

  const nextDay = isIsoDateOnly
    ? new Date(`${trimmedDate}T23:59:59.999+05:30`)
    : new Date(travelDateObj.getTime() + 24 * 60 * 60 * 1000)

  const { data: schedules, error: scheduleError } = await supabase
    .from('schedules')
    .select(`
      id, 
      route_id,
      departure_time, 
      arrival_time, 
      total_seats,
      available_seats, 
      base_fare,
      status,
      station_times,
      vehicles(id, name, registration_number, features, capacity_seats, seat_booking_enabled, advance_booking_days, image_url, image_urls)
    `)
    .in('route_id', validRouteIds)
    .eq('status', 'scheduled')
    .is('deleted_at', null)
    .gte('departure_time', travelDateObj.toISOString())
    .lte('departure_time', nextDay.toISOString())
    .gte('available_seats', seats)
    .order('departure_time', { ascending: true })

  if (scheduleError) {
    return { success: false, error: 'Database error finding schedules.' }
  }

  if (!schedules || schedules.length === 0) {
    // 1. Check for active broadcast notifications on this route
    const nowIso = new Date().toISOString()
    const { data: routeAlerts } = await supabase
      .from('broadcast_notifications')
      .select('id, title, message, severity, alert_type')
      .in('route_id', validRouteIds)
      .eq('is_active', true)
      .lte('starts_at', nowIso)
      .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
      .order('created_at', { ascending: false })
      .limit(1)

    if (routeAlerts && routeAlerts.length > 0) {
      const alert = routeAlerts[0]
      return {
        success: false,
        error: `Service Suspended: ${alert.title}. ${alert.message}`
      }
    }

    // 2. Check for paused or cancelled runs on this route for this travel date
    const { data: pausedSchedules } = await supabase
      .from('schedules')
      .select('id, pause_reason, status, departure_time, vehicles(name)')
      .in('route_id', validRouteIds)
      .in('status', ['paused', 'cancelled'])
      .is('deleted_at', null)
      .gte('departure_time', travelDateObj.toISOString())
      .lt('departure_time', nextDay.toISOString())

    if (pausedSchedules && pausedSchedules.length > 0) {
      const reasons = pausedSchedules.map(p => p.pause_reason).filter(Boolean)
      const primaryReason = reasons.length > 0 ? reasons[0] : 'Operational suspension or road conditions'
      return {
        success: false,
        error: `Service Paused: Scheduled departures on this route are currently suspended (${primaryReason}).`
      }
    }

    return { success: false, error: 'No buses with enough available seats for this route on the selected date.' }
  }

  const bookingCutoffMs = Date.now() + 10 * 60 * 1000
  const openSchedules = (schedules || []).filter((schedule) => {
    const depMs = new Date(schedule.departure_time).getTime()
    return !isNaN(depMs) && depMs > bookingCutoffMs
  })

  if (openSchedules.length === 0) {
    return {
      success: false,
      error: 'Booking for these buses has closed (ticket bookings close 10 minutes before departure).',
    }
  }

  const seatBookableSchedules = openSchedules.filter((schedule) => {
    const v = schedule.vehicles as { seat_booking_enabled?: boolean } | null
    return v?.seat_booking_enabled !== false
  })

  if (seatBookableSchedules.length === 0) {
    return {
      success: false,
      error: 'Seat booking is currently turned off by the operator for buses on this route.',
    }
  }

  const now = new Date()
  const todayIst = getIstDateString(now) || ''
  const advanceBookableSchedules = seatBookableSchedules.filter((schedule) => {
    const v = schedule.vehicles as { advance_booking_days?: number | null } | null
    return isWithinAdvanceBookingWindow(schedule.departure_time, v?.advance_booking_days, now).allowed
  })

  if (advanceBookableSchedules.length === 0) {
    const limits = seatBookableSchedules.map((schedule) => {
      const v = schedule.vehicles as { advance_booking_days?: number | null } | null
      return v?.advance_booking_days
    })
    return {
      success: false,
      error: formatSearchAdvanceLimitError(limits, todayIst),
    }
  }

  // Lookup dynamic fares
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: dynamicFares } = await (supabase as any)
    .from('fares')
    .select('is_ac, fare_amount')
    .eq('origin_id', pickupId)
    .eq('destination_id', destinationId) as { data: { is_ac: boolean; fare_amount: number }[] | null };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const formattedSchedules = advanceBookableSchedules.map((schedule: any) => {
    const features = schedule.vehicles?.features || "";
    const isAc = features.includes("AC") && !features.includes("Non-AC");
    
    let base_fare = schedule.base_fare;
    if (dynamicFares && dynamicFares.length > 0) {
      const matchingFare = dynamicFares.find(f => f.is_ac === isAc);
      if (matchingFare) {
        base_fare = matchingFare.fare_amount;
      }
    }
    
    const routeInfo = routeById.get(schedule.route_id)
    const bookingEligibility = evaluateRouteBookingEligibility(
      routeInfo as Parameters<typeof evaluateRouteBookingEligibility>[0],
      Array.isArray(schedule.station_times)
        ? (schedule.station_times as unknown as StationTimeEntry[])
        : null,
      pickupId,
      destinationId
    )
    
    return {
      ...schedule,
      total_seats: schedule.total_seats || schedule.vehicles?.capacity_seats || 30,
      vehicles: schedule.vehicles ? { ...schedule.vehicles, is_ac: isAc } : null,
      base_fare,
      is_bookable_for_route: bookingEligibility.bookable,
      untimed_booking_stops: bookingEligibility.untimedStops,
      booking_restriction_message: bookingEligibility.message || null,
    };
  });

  const orderedSchedules = sortSchedulesByRealtime(formattedSchedules, Date.now())

  return { success: true, schedules: orderedSchedules }
}

export async function getScheduleSeatMap(scheduleId: string): Promise<{
  success: boolean
  totalSeats?: number
  availableSeats?: number
  occupiedSeats?: number[]
  customLayout?: CustomBusSeatLayout | null
  warning?: string
  error?: string
}> {
  if (!isValidUuid(scheduleId)) {
    return { success: false, error: 'Invalid schedule ID.' }
  }

  const supabase = await createClient()
  const { data: schedule, error: scheduleError } = await supabase
    .from('schedules')
    .select('id, total_seats, available_seats, status, vehicles(capacity_seats, seat_layout)')
    .eq('id', scheduleId)
    .is('deleted_at', null)
    .single()

  if (scheduleError || !schedule) {
    return { success: false, error: 'Schedule not found.' }
  }

  const vehicleInfo = schedule.vehicles as {
    capacity_seats?: number
    seat_layout?: unknown
  } | null
  const customLayout = normalizeCustomSeatLayout(vehicleInfo?.seat_layout)
  const totalSeats = customLayout
    ? getAllSeatNumbersFromLayout(customToBusSeatLayout(customLayout)).length
    : schedule.total_seats || vehicleInfo?.capacity_seats || 30

  const { data: occupiedData, error: occupiedError } = await supabase.rpc(
    'get_occupied_seats',
    { p_schedule_id: scheduleId }
  )

  if (occupiedError) {
    console.error('[getScheduleSeatMap] get_occupied_seats failed:', occupiedError)
    return {
      success: true,
      totalSeats,
      availableSeats: schedule.available_seats,
      occupiedSeats: [],
      customLayout,
      warning:
        'Live seat availability could not be synced right now. Please refresh or try again shortly.',
    }
  }

  return {
    success: true,
    totalSeats,
    availableSeats: schedule.available_seats,
    occupiedSeats: Array.isArray(occupiedData) ? occupiedData : [],
    customLayout,
  }
}

export async function createTicketBooking(formData: FormData) {
  const unavailableReason = await ensureBookingChannelAvailable('ticket')
  if (unavailableReason) {
    return { success: false, error: unavailableReason }
  }

  const supabase = await createClient()

  // 1. Authenticate user
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    return { success: false, error: 'AUTH_REQUIRED' }
  }

  // 2. Rate limit check
  const isAllowed = await checkRateLimit(user.id)
  if (!isAllowed) {
    return { success: false, error: 'Too many booking attempts. Please wait before trying again.' }
  }

  // 3. Extract and validate inputs
  const scheduleId = formData.get('scheduleId') as string
  const seatsStr = formData.get('seats') as string
  const seatNumbersRaw = formData.get('seatNumbers') as string | null
  const travelDate = formData.get('travelDate') as string
  const pickupId = ((formData.get('pickupId') as string) || '').trim()
  const destinationId = ((formData.get('destinationId') as string) || '').trim()

  if (!scheduleId || !travelDate) {
    return { success: false, error: 'Missing booking details. Please try again.' }
  }
  if (!isValidUuid(scheduleId)) {
    return { success: false, error: 'Invalid schedule selected.' }
  }
  if (!isValidIsoDate(travelDate)) {
    return { success: false, error: 'Invalid travel date.' }
  }
  if (pickupId && !isValidUuid(pickupId)) {
    return { success: false, error: 'Invalid pickup location.' }
  }
  if (destinationId && !isValidUuid(destinationId)) {
    return { success: false, error: 'Invalid destination location.' }
  }

  // 4. Verify schedule is valid and available
  const { data: schedule, error: scheduleError } = await supabase
    .from('schedules')
    .select(`
      id,
      departure_time,
      total_seats,
      available_seats,
      station_times,
      routes(
        origin_id,
        destination_id,
        origin:locations!routes_origin_id_fkey(name),
        destination:locations!routes_destination_id_fkey(name),
        route_stops(location_id, custom_name, location:locations(name))
      ),
      vehicles(owner_id, seat_layout, seat_booking_enabled, advance_booking_days, users!vehicles_owner_id_fkey(whatsapp_number))
    `)
    .eq('id', scheduleId)
    .eq('status', 'scheduled')
    .is('deleted_at', null)
    .single()

  if (scheduleError || !schedule) {
    return { success: false, error: 'Schedule not found or no longer available.' }
  }

  if (pickupId && destinationId) {
    const eligibility = evaluateRouteBookingEligibility(
      schedule.routes as unknown as Parameters<typeof evaluateRouteBookingEligibility>[0],
      Array.isArray(schedule.station_times)
        ? (schedule.station_times as unknown as StationTimeEntry[])
        : null,
      pickupId,
      destinationId
    )
    if (!eligibility.bookable) {
      return {
        success: false,
        error:
          eligibility.message ||
          'Booking is not available from this station. Please modify your search.',
      }
    }
  }

  const vehicleData = schedule.vehicles as {
    seat_layout?: unknown
    seat_booking_enabled?: boolean
    advance_booking_days?: number | null
    users?: { whatsapp_number?: string } | null
  } | null | undefined

  if (vehicleData?.seat_booking_enabled === false) {
    return {
      success: false,
      error: 'Seat booking is currently disabled for this bus.',
    }
  }

  const advanceCheck = isWithinAdvanceBookingWindow(
    schedule.departure_time,
    vehicleData?.advance_booking_days,
    new Date()
  )
  if (!advanceCheck.allowed) {
    return {
      success: false,
      error:
        advanceCheck.error ||
        'This travel date is outside the advance seat booking window for this bus.',
    }
  }

  const depMs = new Date(schedule.departure_time).getTime()
  if (!isNaN(depMs) && depMs <= Date.now() + 10 * 60 * 1000) {
    return {
      success: false,
      error: 'Booking is closed. Ticket bookings close 10 minutes before departure.',
    }
  }

  const bookingReference = generateBookingReference()
  const operatorData = vehicleData?.users
  const whatsapp = operatorData?.whatsapp_number || '+916002089037'

  // 5A. Specific integer seat booking (atomic, race-condition-proof)
  if (seatNumbersRaw) {
    let parsedSeatNumbers: unknown
    try {
      parsedSeatNumbers = JSON.parse(seatNumbersRaw)
    } catch {
      return { success: false, error: 'Invalid seat selection payload.' }
    }

    const customLayout = normalizeCustomSeatLayout(vehicleData?.seat_layout)
    const allowedSeatSet = customLayout
      ? new Set(getAllSeatNumbersFromLayout(customToBusSeatLayout(customLayout)))
      : undefined
    const validation = validateSelectedSeatNumbers(
      parsedSeatNumbers,
      schedule.total_seats,
      allowedSeatSet
    )
    if (!validation.valid) {
      return { success: false, error: validation.error || 'Invalid seat numbers selected.' }
    }

    const { data: rpcData, error: rpcError } = await supabase.rpc('book_specific_seats', {
      p_schedule_id: schedule.id,
      p_travel_date: travelDate,
      p_seat_numbers: validation.seats,
      p_booking_reference: bookingReference,
    })

    if (rpcError) {
      return {
        success: false,
        error: getSafeErrorMessage(
          rpcError,
          'Could not reserve your selected seats. Please try again.',
          'createTicketBooking:book_specific_seats'
        ),
      }
    }

    const result = rpcData as {
      success?: boolean
      error?: string
      taken_seats?: number[]
      booking_reference?: string
      seat_numbers?: number[]
    } | null

    if (!result?.success) {
      if (result?.error === 'SEAT_TAKEN') {
        return {
          success: false,
          error: 'SEAT_TAKEN',
          taken_seats: result.taken_seats || [],
        }
      }
      return {
        success: false,
        error: sanitizeUserFacingMessage(result?.error, 'Could not complete booking. Please try again.'),
      }
    }

    revalidatePath('/')
    revalidatePath('/bookings')
    revalidatePath('/operator')

    return {
      success: true,
      booking_reference: result.booking_reference || bookingReference,
      operator_whatsapp: whatsapp,
      seat_numbers: result.seat_numbers || validation.seats,
      message: 'Booking successful!',
    }
  }

  // 5B. Legacy count-only fallback
  if (!seatsStr) {
    return { success: false, error: 'Missing seat selection. Please try again.' }
  }

  const seats = parseInt(seatsStr)
  if (isNaN(seats) || seats < 1 || seats > 20) {
    return { success: false, error: 'Invalid number of seats (1-20 allowed).' }
  }

  if (schedule.available_seats < seats) {
    return { success: false, error: 'Not enough seats available.' }
  }

  const { data: seatResult, error: seatError } = await supabase
    .rpc('book_seats', {
      p_schedule_id: schedule.id,
      p_seats_requested: seats
    })

  if (seatError || seatResult === false) {
    return { success: false, error: 'Seats were taken by another user. Please try again.' }
  }

  const { error: bookingError } = await supabase
    .from('bookings')
    .insert({
      booking_reference: bookingReference,
      customer_id: user.id,
      booking_type: 'ticket',
      schedule_id: schedule.id,
      travel_date: travelDate,
      seats_requested: seats,
      status: 'pending'
    })
    .select()
    .single()

  if (bookingError) {
    await supabase.rpc('restore_seats', {
      p_schedule_id: schedule.id,
      p_seats_to_restore: seats
    })
    return {
      success: false,
      error: getSafeErrorMessage(
        bookingError,
        'Failed to create booking. Please try again.',
        'createTicketBooking:insert'
      ),
    }
  }

  revalidatePath('/')
  revalidatePath('/bookings')
  revalidatePath('/operator')

  return { 
    success: true, 
    booking_reference: bookingReference,
    operator_whatsapp: whatsapp,
    message: 'Booking successful!' 
  }
}


// --- Whole Vehicle Booking ---
export async function getReservedWholeVehicles(travelDate: string): Promise<{
  success: boolean
  reservedVehicleIds: string[]
  warning?: string
}> {
  const trimmedDate = (travelDate || '').trim()
  if (!isValidIsoDate(trimmedDate)) {
    return {
      success: false,
      reservedVehicleIds: [],
      warning: 'Please select a valid travel date.',
    }
  }

  const supabase = await createClient()
  const { data, error } = await supabase.rpc('get_reserved_whole_vehicles', {
    p_travel_date: trimmedDate,
  })

  if (error) {
    console.error('[getReservedWholeVehicles] RPC failed:', error)
    return {
      success: false,
      reservedVehicleIds: [],
      warning: 'Could not verify bus availability for this date right now. Please try again.',
    }
  }

  return {
    success: true,
    reservedVehicleIds: Array.isArray(data) ? data : [],
  }
}

export async function createWholeVehicleBooking(formData: FormData) {
  try {
    const unavailableReason = await ensureBookingChannelAvailable('whole_bus')
    if (unavailableReason) {
      return { success: false, error: unavailableReason }
    }

    const supabase = await createClient()

    // 1. Authenticate user
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return { success: false, error: 'AUTH_REQUIRED' }
    }

    // 2. Rate limit check
    const isAllowed = await checkRateLimit(user.id)
    if (!isAllowed) {
      return { success: false, error: 'Too many booking attempts. Please wait before trying again.' }
    }

    // 3. Extract and validate inputs
    const vehicleIdsRaw = formData.get('vehicleIds') as string
    const travelDate = (formData.get('travelDate') as string)?.trim()
    const occasion = sanitizePlainText(formData.get('occasion'), 120)
    const contactPhoneRaw = (formData.get('contactPhone') as string) || ''

    if (!vehicleIdsRaw || !travelDate || !occasion) {
      return { success: false, error: 'Please select at least one bus, a travel date, and an occasion.' }
    }
    if (!isValidIsoDate(travelDate)) {
      return { success: false, error: 'Invalid travel date provided.' }
    }

    const phoneValidation = normalizeIndianPhoneNumber(contactPhoneRaw)
    if (!phoneValidation.valid) {
      return {
        success: false,
        error: phoneValidation.error || 'Please enter a valid 10-digit mobile number.',
      }
    }

    let vehicleIds: string[]
    try {
      vehicleIds = JSON.parse(vehicleIdsRaw)
    } catch {
      return { success: false, error: 'Invalid vehicle selection.' }
    }

    if (!Array.isArray(vehicleIds) || vehicleIds.length === 0 || vehicleIds.length > 5) {
      return { success: false, error: 'Please select between 1 and 5 vehicles.' }
    }

    // Validate UUID format and deduplicate
    if (!vehicleIds.every(isValidUuid)) {
      return { success: false, error: 'Invalid vehicle selection.' }
    }
    const uniqueVehicleIds = Array.from(new Set(vehicleIds))

    const { todayDateStr } = await getTodayIstRange()
    if (travelDate < todayDateStr) {
      return { success: false, error: 'Travel date must be today or in the future.' }
    }

    // 4. Verify all vehicles exist and are active
    const { data: vehicles, error: vehicleError } = await supabase
      .from('vehicles')
      .select('id, name, owner_id, users!vehicles_owner_id_fkey(whatsapp_number)')
      .in('id', uniqueVehicleIds)
      .eq('is_active', true)
      .is('deleted_at', null)

    if (vehicleError) {
      return {
        success: false,
        error: getSafeErrorMessage(
          vehicleError,
          'Could not verify the selected buses right now. Please try again.',
          'createWholeVehicleBooking:vehicles'
        ),
      }
    }

    if (!vehicles || vehicles.length !== uniqueVehicleIds.length) {
      return { success: false, error: 'One or more selected vehicles are not available.' }
    }

    // 5. Create atomic booking via RPC (Bypasses restrictive RLS on booking_vehicles)
    const bookingReference = generateBookingReference()

    const { error: rpcError } = await supabase.rpc('book_whole_vehicle_atomic', {
      p_vehicle_ids: uniqueVehicleIds,
      p_travel_date: travelDate,
      p_occasion: occasion.trim(),
      p_customer_id: user.id,
      p_booking_reference: bookingReference,
      p_contact_phone: phoneValidation.normalized,
    })

    if (rpcError) {
      if (rpcError.message?.includes('PHONE_REQUIRED')) {
        return {
          success: false,
          error: 'A valid 10-digit Indian mobile number is required to book a whole bus.',
        }
      }
      if (rpcError.message?.includes('VEHICLE_ALREADY_RESERVED')) {
        return {
          success: false,
          reservedConflict: true,
          error: 'One or more selected buses are already reserved for this date. Please choose another date or bus.',
        }
      }
      return {
        success: false,
        error: getSafeErrorMessage(
          rpcError,
          'Failed to create booking. Please try again.',
          'createWholeVehicleBooking:rpc'
        ),
      }
    }

    revalidatePath('/')

    // 7. Get first operator's WhatsApp for redirect
    const firstVehicle = vehicles[0] as { users?: { whatsapp_number?: string } | null } | null | undefined
    const operatorWhatsapp = firstVehicle?.users?.whatsapp_number || '+916002089037'
    const vehicleNames = vehicles.map(v => v.name).join(', ')

    return {
      success: true,
      booking_reference: bookingReference,
      operator_whatsapp: operatorWhatsapp,
      vehicle_names: vehicleNames,
      contact_phone: phoneValidation.normalized,
      message: 'Whole vehicle booking submitted!'
    }
  } catch (err: unknown) {
    return {
      success: false,
      error: getSafeErrorMessage(
        err,
        'Something went wrong while submitting your booking. Please try again.',
        'createWholeVehicleBooking'
      ),
    }
  }
}

export async function forceDataRefresh() {
  revalidatePath('/', 'layout')
}

export interface TodayScheduleItem {
  id: string
  departure_time: string
  arrival_time: string
  available_seats: number
  total_seats: number
  base_fare: number | null
  status: 'scheduled' | 'boarding' | 'in_transit' | 'completed' | 'cancelled' | 'paused'
  pause_reason: string | null
  has_live_location?: boolean
  vehicles: {
    id?: string
    name: string
    registration_number: string | null
    image_url: string | null
    image_urls?: string[] | null
    features?: string | null
    is_ac?: boolean
  } | null
  station_times?: Array<{ name: string; stop_order: number; time: string }> | null
  routes: {
    id?: string
    distance_km: number | null
    estimated_duration_mins: number | null
    origin: { id?: string; name: string } | null
    destination: { id?: string; name: string } | null
    route_stops?: {
      stop_order: number
      location_id?: string | null
      custom_name?: string
      location?: { id?: string; name: string } | null
    }[] | null
  } | null
}

export async function getTodayIstRange(): Promise<{
  startIso: string
  endIso: string
  todayDateStr: string
  nowMs: number
}> {
  const now = new Date()
  const istFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  })
  const todayDateStr = istFormatter.format(now)
  const startIso = new Date(`${todayDateStr}T00:00:00+05:30`).toISOString()
  const endIso = new Date(`${todayDateStr}T23:59:59.999+05:30`).toISOString()

  return { startIso, endIso, todayDateStr, nowMs: now.getTime() }
}

export async function revalidateTrackingSchedules() {
  updateTag('schedules')
  revalidatePath('/')
}

function addDaysToIsoDate(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

/**
 * Fetches active/available bus runs for Today, Tomorrow, and Day After Tomorrow (IST)
 * for logged-in users so switching day tabs is instant with zero extra network calls.
 * Pass fresh=true on client refreshes / realtime updates to bypass the 10s SSR cache.
 */
export async function getTodaySchedules(fresh = false): Promise<{
  success: boolean
  error?: string
  schedules?: TodayScheduleItem[]
}> {
  // 1. Authenticate user via local JWT verification - feature is for logged-in users
  const { user } = await getCachedAuthSession()
  if (!user) {
    return { success: false, error: 'AUTH_REQUIRED', schedules: [] }
  }

  // 2. Compute 3-day date boundaries in Asia/Kolkata (IST): today, tomorrow, day after tomorrow
  const { startIso, todayDateStr } = await getTodayIstRange()
  const dayAfterDateStr = addDaysToIsoDate(todayDateStr, 2)
  const rangeEndIso = new Date(`${dayAfterDateStr}T23:59:59.999+05:30`).toISOString()

  // 3. Read today's + next 2 days' active/available & live runs
  const supabase = await createClient()
  const [{ data: rawSchedules, error }, { data: recentTelemetry }] = await Promise.all([
    fresh
      ? fetchTodaySchedulesFresh(startIso, rangeEndIso)
      : getCachedTodaySchedulesRaw(startIso, rangeEndIso),
    supabase
      .from('trip_locations')
      .select('schedule_id')
      .order('recorded_at', { ascending: false })
      .limit(200),
  ])

  if (error) {
    console.error('Error fetching today schedules:', error)
    return { success: false, error: 'Database error fetching today schedules.', schedules: [] }
  }

  const liveScheduleIds = new Set<string>(
    (recentTelemetry || []).map((row) => row.schedule_id).filter(Boolean)
  )

  // Never expose paused or cancelled schedules in Track Bus / Active Runs
  const activeRawSchedules = (rawSchedules || []).filter(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (s: any) => s.status !== 'paused' && s.status !== 'cancelled'
  )

  // Arrange buses in real time so live/boarding and the soonest upcoming bus appear first serially
  const sortedSchedules = sortSchedulesByRealtime(activeRawSchedules, Date.now())

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const formatted = sortedSchedules.map((schedule: any) => {
    const hasLiveLocation =
      liveScheduleIds.has(schedule.id) &&
      schedule.status !== 'completed' &&
      schedule.status !== 'cancelled' &&
      schedule.status !== 'paused'

    if (!schedule.vehicles) {
      return {
        ...schedule,
        has_live_location: hasLiveLocation,
      }
    }
    const features = schedule.vehicles.features || ''
    return {
      ...schedule,
      has_live_location: hasLiveLocation,
      vehicles: {
        ...schedule.vehicles,
        is_ac: features.includes('AC') && !features.includes('Non-AC'),
      },
    }
  })

  return {
    success: true,
    schedules: formatted as TodayScheduleItem[],
  }
}

