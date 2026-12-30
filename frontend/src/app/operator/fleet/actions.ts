'use server'

import { createClient } from '@/utils/supabase/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { parseOptionalIndianPhone } from '@/utils/phone'
import { revalidatePath, updateTag } from 'next/cache'
import { validateDriverId, UUID_REGEX } from './driverValidation'
import { getSafeAuthErrorMessage, getSafeErrorMessage } from '@/lib/errorMessages'
import { checkUniqueEmailAndPhone } from '@/lib/uniqueAccountCheck'
import { validateCustomSeatLayout } from '@/lib/busSeatLayout'
import { sanitizePlainText } from '@/lib/inputValidation'
import { getVehicleImages, MAX_VEHICLE_IMAGES, parseImageUrlsJson } from '@/lib/vehicleImages'
import { parseAdvanceBookingDaysInput } from '@/lib/advanceBooking'
import type { Json } from '@/types/database.types'
import type { SupabaseClient } from '@supabase/supabase-js'

// Validation constants
const IMAGE_URL_REGEX = /^\/images\/[a-zA-Z0-9_\-]+\.(jpg|jpeg|png|webp)$/
const MAX_VEHICLE_IMAGE_BYTES = 2 * 1024 * 1024 // 2 MB
const ALLOWED_IMAGE_MIME_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

function detectImageExtensionFromBytes(buf: Uint8Array): string | null {
  if (buf.length < 12) return null
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg'
  // PNG: 89 50 4E 47
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png'
  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) {
    return 'webp'
  }
  return null
}

function isAllowedVehicleImageUrl(url: string): boolean {
  if (IMAGE_URL_REGEX.test(url)) return true
  const baseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (!baseUrl) return false
  const prefix = `${baseUrl.replace(/\/$/, '')}/storage/v1/object/public/vehicle-images/`
  return url.startsWith(prefix) && !url.includes('..')
}

function extractOwnedStoragePath(url: string, ownerId: string): string | null {
  const marker = '/storage/v1/object/public/vehicle-images/'
  const idx = url.indexOf(marker)
  if (idx < 0) return null
  const oldPath = url.slice(idx + marker.length)
  if (!oldPath || oldPath.includes('..') || !oldPath.startsWith(`${ownerId}/`)) {
    return null
  }
  return oldPath
}

function validateVehicleImageUrls(urls: string[]): { urls: string[]; error?: string } {
  const deduped: string[] = []
  const seen = new Set<string>()
  for (const raw of urls) {
    const u = raw.trim()
    if (!u || seen.has(u)) continue
    if (!isAllowedVehicleImageUrl(u)) {
      return { urls: [], error: 'One or more bus photo URLs are invalid.' }
    }
    seen.add(u)
    deduped.push(u)
  }
  if (deduped.length > MAX_VEHICLE_IMAGES) {
    return {
      urls: [],
      error: `You can upload up to ${MAX_VEHICLE_IMAGES} photos per bus.`,
    }
  }
  return { urls: deduped }
}

async function uploadVehiclePhoto(
  supabase: SupabaseClient,
  ownerId: string,
  photoFile: File,
  fileLabel: string,
  logContext: string
): Promise<{ publicUrl?: string; objectPath?: string; error?: string }> {
  if (photoFile.size > MAX_VEHICLE_IMAGE_BYTES) {
    return { error: 'Photo is too large. Maximum allowed size is 2 MB.' }
  }

  const mimeExt = ALLOWED_IMAGE_MIME_TYPES[photoFile.type]
  if (!mimeExt) {
    return { error: 'Only JPG, PNG, or WebP images are allowed.' }
  }

  const arrayBuffer = await photoFile.arrayBuffer()
  const bytes = new Uint8Array(arrayBuffer)
  const detectedExt = detectImageExtensionFromBytes(bytes)
  if (!detectedExt) {
    return { error: 'Uploaded file is not a valid JPG, PNG, or WebP image.' }
  }

  const uniqueSuffix = Math.random().toString(36).slice(2, 8)
  const objectPath = `${ownerId}/${fileLabel}-${Date.now()}-${uniqueSuffix}.${detectedExt}`
  const { error: uploadErr } = await supabase.storage
    .from('vehicle-images')
    .upload(objectPath, bytes, {
      contentType:
        detectedExt === 'jpg'
          ? 'image/jpeg'
          : detectedExt === 'png'
          ? 'image/png'
          : 'image/webp',
      upsert: true,
      cacheControl: '3600',
    })

  if (uploadErr) {
    return {
      error: getSafeErrorMessage(
        uploadErr,
        'Could not upload bus photo. Please try again.',
        logContext
      ),
    }
  }

  const { data: publicUrlData } = supabase.storage
    .from('vehicle-images')
    .getPublicUrl(objectPath)
  return { publicUrl: publicUrlData.publicUrl, objectPath }
}

/**
 * Upsert a vehicle. If vehicleId is provided, updates existing; otherwise creates new.
 * owner_id is ALWAYS set server-side from auth.uid().
 */
export async function upsertVehicle(formData: FormData) {
  const supabase = await createClient()

  // 1. Identity from server
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    return { success: false, error: 'You must be logged in.' }
  }

  // 2. Verify role = operator and not suspended
  const { data: profile } = await supabase
    .from('users')
    .select('role, verification_status')
    .eq('id', user.id)
    .single()

  if (profile?.role !== 'operator') {
    return { success: false, error: 'Only operators can manage vehicles.' }
  }
  if (profile.verification_status === 'suspended') {
    return { success: false, error: 'Your operator account is temporarily suspended.' }
  }

  // 3. Extract and validate ONLY whitelisted fields
  const vehicleId = formData.get('vehicle_id') as string | null
  const name = sanitizePlainText(formData.get('name'), 100)
  const vehicle_type = (formData.get('vehicle_type') as string)?.trim() || 'bus'
  const capacity_seats_str = formData.get('capacity_seats') as string
  const features = sanitizePlainText(formData.get('features'), 160) || null
  const registration_number = sanitizePlainText(formData.get('registration_number'), 40) || null
  let image_url = (formData.get('image_url') as string)?.trim() || null
  const parsedImageUrls = parseImageUrlsJson(formData.get('image_urls'))
  const photoEntry = formData.get('photo')
  const is_active = formData.get('is_active') === 'true'

  // Validate required fields
  if (!name || name.length < 2 || name.length > 100) {
    return { success: false, error: 'Vehicle name must be between 2 and 100 characters.' }
  }

  if (vehicle_type !== 'bus') {
    return { success: false, error: 'Only bus vehicle type is supported.' }
  }

  const capacity_seats = parseInt(capacity_seats_str)
  if (isNaN(capacity_seats) || capacity_seats < 1 || capacity_seats > 100) {
    return { success: false, error: 'Capacity must be between 1 and 100 seats.' }
  }

  let image_urls: string[] = []
  if (parsedImageUrls !== null) {
    const validatedUrls = validateVehicleImageUrls(parsedImageUrls)
    if (validatedUrls.error) {
      return { success: false, error: validatedUrls.error }
    }
    image_urls = validatedUrls.urls
    image_url = image_urls[0] || null
  } else if (image_url) {
    // Validate legacy single image_url: relative /images/ path or uploaded vehicle-images storage URL
    if (!isAllowedVehicleImageUrl(image_url)) {
      return { success: false, error: 'Image URL must be a valid bus image path.' }
    }
    image_urls = [image_url]
  }

  // Upload single photo if provided directly
  let uploadedObjectPath: string | null = null
  if (photoEntry instanceof File && photoEntry.size > 0) {
    if (image_urls.length >= MAX_VEHICLE_IMAGES) {
      return { success: false, error: `You can upload up to ${MAX_VEHICLE_IMAGES} photos per bus.` }
    }
    const fileLabel = vehicleId && UUID_REGEX.test(vehicleId) ? vehicleId : 'new-bus'
    const uploadRes = await uploadVehiclePhoto(
      supabase,
      user.id,
      photoEntry,
      fileLabel,
      'upsertVehicle:upload'
    )
    if (uploadRes.error || !uploadRes.publicUrl) {
      return { success: false, error: uploadRes.error || 'Could not upload bus photo. Please try again.' }
    }
    image_urls = [uploadRes.publicUrl, ...image_urls.filter((u) => u !== uploadRes.publicUrl)]
    image_url = image_urls[0] || null
    uploadedObjectPath = uploadRes.objectPath || null
  }

  // 4. Build whitelisted payload — owner_id is ALWAYS from auth
  const payload = {
    owner_id: user.id,
    name,
    vehicle_type,
    capacity_seats,
    features,
    registration_number,
    image_url,
    image_urls,
    is_active,
  }

  if (vehicleId) {
    // UPDATE — verify ownership first
    const { data: existing } = await supabase
      .from('vehicles')
      .select('owner_id')
      .eq('id', vehicleId)
      .is('deleted_at', null)
      .single()

    if (!existing || existing.owner_id !== user.id) {
      if (uploadedObjectPath) {
        await supabase.storage.from('vehicle-images').remove([uploadedObjectPath]).catch(() => {})
      }
      return { success: false, error: 'You can only update your own vehicles.' }
    }

    const { error: updateError } = await supabase
      .from('vehicles')
      .update(payload)
      .eq('id', vehicleId)
      .eq('owner_id', user.id)

    if (updateError) {
      if (uploadedObjectPath) {
        await supabase.storage.from('vehicle-images').remove([uploadedObjectPath]).catch(() => {})
      }
      return { success: false, error: getSafeErrorMessage(updateError, 'Failed to update vehicle. Please try again.', 'upsertVehicle:update') }
    }
  } else {
    // INSERT
    const { error: insertError } = await supabase
      .from('vehicles')
      .insert(payload)

    if (insertError) {
      if (uploadedObjectPath) {
        await supabase.storage.from('vehicle-images').remove([uploadedObjectPath]).catch(() => {})
      }
      return { success: false, error: getSafeErrorMessage(insertError, 'Failed to add vehicle. Please try again.', 'upsertVehicle:insert') }
    }
  }

  updateTag('vehicles')
  updateTag('schedules')
  revalidatePath('/operator/fleet')
  revalidatePath('/operator')
  revalidatePath('/')
  return { success: true }
}

/**
 * Upsert a route. owner_id is ALWAYS set server-side from auth.uid().
 */
export async function upsertRoute(formData: FormData) {
  const supabase = await createClient()

  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    return { success: false, error: 'You must be logged in.' }
  }

  const { data: profile } = await supabase
    .from('users')
    .select('role, verification_status')
    .eq('id', user.id)
    .single()

  if (profile?.role !== 'operator' || profile?.verification_status !== 'verified') {
    return { success: false, error: 'Only verified operators can manage routes.' }
  }

  const routeId = formData.get('route_id') as string | null
  const origin_id = formData.get('origin_id') as string
  const destination_id = formData.get('destination_id') as string
  const distance_km_str = formData.get('distance_km') as string
  const estimated_duration_mins_str = formData.get('estimated_duration_mins') as string

  if (!origin_id || !destination_id) {
    return { success: false, error: 'Origin and destination are required.' }
  }

  if (origin_id === destination_id) {
    return { success: false, error: 'Origin and destination must be different.' }
  }

  const distance_km = distance_km_str ? parseFloat(distance_km_str) : null
  const estimated_duration_mins = estimated_duration_mins_str ? parseInt(estimated_duration_mins_str) : null

  const parsedDistanceKm = distance_km !== null && !isNaN(distance_km) ? distance_km : null
  const parsedDurationMins = estimated_duration_mins !== null && !isNaN(estimated_duration_mins) ? estimated_duration_mins : null

  if (routeId) {
    // UPDATE — verify ownership
    const { data: existing } = await supabase
      .from('routes')
      .select('owner_id')
      .eq('id', routeId)
      .single()

    if (existing?.owner_id !== user.id) {
      return { success: false, error: 'You can only update routes you own.' }
    }

    const { error: updateError } = await supabase
      .from('routes')
      .update({
        owner_id: user.id,
        origin_id,
        destination_id,
        is_active: true,
        distance_km: parsedDistanceKm,
        estimated_duration_mins: parsedDurationMins,
      })
      .eq('id', routeId)

    if (updateError) {
      return { success: false, error: getSafeErrorMessage(updateError, 'Failed to update route. Please try again.', 'upsertRoute:update') }
    }

    const { data: syncData } = await supabase.rpc('operator_sync_route_station_times', {
      p_route_id: routeId,
    })
    const syncRes = syncData as { updated_templates?: number; updated_schedules?: number } | null
    const updatedTemplates = syncRes?.updated_templates ?? 0
    const updatedSchedules = syncRes?.updated_schedules ?? 0

    updateTag('schedules')
    revalidatePath('/operator/fleet')
    revalidatePath('/operator')
    revalidatePath('/bookings')
    revalidatePath('/')
    return {
      success: true,
      routeId,
      message:
        updatedTemplates > 0 || updatedSchedules > 0
          ? `Route updated and synced to ${updatedTemplates} template${updatedTemplates === 1 ? '' : 's'} and ${updatedSchedules} scheduled run${updatedSchedules === 1 ? '' : 's'}.`
          : 'Route updated successfully.',
    }
  } else {
    const { data: inserted, error: insertError } = await supabase
      .from('routes')
      .insert({
        owner_id: user.id,
        origin_id,
        destination_id,
        is_active: true,
        distance_km: parsedDistanceKm,
        estimated_duration_mins: parsedDurationMins,
      })
      .select('id')
      .single()

    if (insertError) {
      return { success: false, error: getSafeErrorMessage(insertError, 'Failed to create route. Please try again.', 'upsertRoute:insert') }
    }

    revalidatePath('/operator/fleet')
    return { success: true, routeId: inserted?.id }
  }
}

/**
 * Replace all intermediate stops for a route.
 * Deletes existing stops then inserts the new ordered list atomically.
 * Each stop must have either a location_id (from the locations table) or a custom_name.
 */
export async function upsertRouteStops(
  routeId: string,
  stops: Array<{ location_id?: string | null; custom_name?: string | null }>
) {
  const supabase = await createClient()

  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    return { success: false, error: 'You must be logged in.' }
  }

  // Verify the caller owns this route
  const { data: route } = await supabase
    .from('routes')
    .select('owner_id')
    .eq('id', routeId)
    .single()

  if (!route) {
    return { success: false, error: 'Route not found.' }
  }
  if (route.owner_id !== user.id) {
    return { success: false, error: 'You can only edit stops on routes you own.' }
  }

  // Delete all existing stops for this route first
  const { error: deleteError } = await supabase
    .from('route_stops')
    .delete()
    .eq('route_id', routeId)

  if (deleteError) {
    return { success: false, error: getSafeErrorMessage(deleteError, 'Failed to clear existing stops. Please try again.', 'upsertRouteStops:delete') }
  }

  // Insert new stops if any
  if (stops.length > 0) {
    const rows = stops.map((s, idx) => ({
      route_id: routeId,
      location_id: s.location_id || null,
      custom_name: s.custom_name?.trim() || null,
      stop_order: idx + 1,
    }))

    const { error: insertError } = await supabase
      .from('route_stops')
      .insert(rows)

    if (insertError) {
      return { success: false, error: getSafeErrorMessage(insertError, 'Failed to save stops. Please try again.', 'upsertRouteStops:insert') }
    }
  }

  const { data: syncData } = await supabase.rpc('operator_sync_route_station_times', {
    p_route_id: routeId,
  })
  const syncRes = syncData as { updated_templates?: number; updated_schedules?: number } | null
  const updatedTemplates = syncRes?.updated_templates ?? 0
  const updatedSchedules = syncRes?.updated_schedules ?? 0

  updateTag('schedules')
  revalidatePath('/operator/fleet')
  revalidatePath('/operator')
  revalidatePath('/bookings')
  revalidatePath('/')
  return {
    success: true,
    message:
      updatedTemplates > 0 || updatedSchedules > 0
        ? `Stops saved and synced to ${updatedTemplates} template${updatedTemplates === 1 ? '' : 's'} and ${updatedSchedules} scheduled run${updatedSchedules === 1 ? '' : 's'}.`
        : 'Route stops saved successfully.',
  }
}

/**
 * Adds a new destination/location to public.locations so operators can use it
 * as an origin, destination, or intermediate stop, and customers can search it on the homepage.
 */
export async function addLocation(formData: FormData) {
  const supabase = await createClient()
  const { user, error: authErr } = await requireOperator(supabase)
  if (!user || authErr) {
    return { success: false, error: authErr || 'You must be logged in.' }
  }

  const name = sanitizePlainText(formData.get('name'), 100)
  const description = sanitizePlainText(formData.get('description'), 200)

  if (!name || name.length < 2) {
    return { success: false, error: 'Destination name must be at least 2 characters.' }
  }

  const { data: rpcData, error: rpcError } = await supabase.rpc('operator_add_location', {
    p_name: name,
    p_description: description || undefined,
  })

  if (rpcError) {
    return {
      success: false,
      error: getSafeErrorMessage(
        rpcError,
        'Failed to add destination. Please try again.',
        'addLocation:rpc'
      ),
    }
  }

  const result = rpcData as {
    success?: boolean
    error?: string
    message?: string
    location?: { id: string; name: string; description: string | null }
  } | null

  if (!result?.success || !result.location) {
    return {
      success: false,
      error: result?.error || 'Failed to add destination. Please try again.',
    }
  }

  updateTag('locations')
  revalidatePath('/operator/fleet')
  revalidatePath('/')
  return {
    success: true,
    location: result.location,
    message: result.message || `Destination "${result.location.name}" added successfully.`,
  }
}

/**
 * Soft-deletes a destination/location created by the calling verified operator.
 * Pre-existing/system destinations and destinations created by other operators cannot be removed.
 * Also blocks removal while active routes or route stops still reference the destination.
 */
export async function deleteLocation(locationId: string) {
  if (!UUID_REGEX.test(locationId || '')) {
    return { success: false, error: 'Invalid destination ID.' }
  }

  const supabase = await createClient()
  const { user, error: authErr } = await requireOperator(supabase)
  if (!user || authErr) {
    return { success: false, error: authErr || 'You must be logged in.' }
  }

  const { data: rpcData, error: rpcError } = await supabase.rpc('operator_delete_location', {
    p_location_id: locationId,
  })

  if (rpcError) {
    return {
      success: false,
      error: getSafeErrorMessage(
        rpcError,
        'Failed to remove destination. Please try again.',
        'deleteLocation:rpc'
      ),
    }
  }

  const result = rpcData as { success?: boolean; error?: string; message?: string } | null
  if (!result?.success) {
    return {
      success: false,
      error: result?.error || 'Failed to remove destination. Please try again.',
    }
  }

  updateTag('locations')
  revalidatePath('/operator/fleet')
  revalidatePath('/')
  return {
    success: true,
    message: result.message || 'Destination removed successfully.',
  }
}

/**
 * Soft-deletes a custom route owned by the calling operator via atomic SECURITY DEFINER RPC
 * (avoids the SELECT-policy conflict when setting deleted_at/is_active on public.routes).
 * Blocks deletion when active schedules or recurring templates still reference the route.
 * System/global routes (owner_id IS NULL) cannot be deleted by operators.
 */
export async function deleteRoute(routeId: string) {
  if (!UUID_REGEX.test(routeId || '')) {
    return { success: false, error: 'Invalid route ID.' }
  }

  const supabase = await createClient()
  const { user, error: authErr } = await requireOperator(supabase)
  if (!user || authErr) {
    return { success: false, error: authErr || 'You must be logged in.' }
  }

  const { data: rpcData, error: rpcError } = await supabase.rpc('delete_operator_route', {
    p_route_id: routeId,
  })

  if (rpcError) {
    return {
      success: false,
      error: getSafeErrorMessage(
        rpcError,
        'Failed to delete route. Please try again.',
        'deleteRoute:rpc'
      ),
    }
  }

  const result = rpcData as { success?: boolean; error?: string; message?: string } | null
  if (!result?.success) {
    return {
      success: false,
      error: result?.error || 'Failed to delete route. Please try again.',
    }
  }

  updateTag('schedules')
  updateTag('broadcasts')
  revalidatePath('/operator/fleet')
  revalidatePath('/operator')
  revalidatePath('/')
  return { success: true, message: result.message || 'Route deleted successfully.' }
}


/**
 * Create or update a schedule run with driver assignment.
 * Supports:
 * 1. Updating existing schedule run (if schedule_id is provided).
 * 2. Creating a daily schedule run with station_times (automatically creates a template and materializes runs).
 * 3. Creating a single schedule run with departure_time / arrival_time directly in public.schedules.
 * Persists driver_id to public.schedules and validates driver role server-side.
 */
export async function upsertSchedule(
  formData: FormData,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  clientOverride?: SupabaseClient<any, any, any>
) {
  const supabase = clientOverride || await createClient()

  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    return { success: false, error: 'You must be logged in.' }
  }

  const { data: profile } = await supabase
    .from('users')
    .select('role, verification_status')
    .eq('id', user.id)
    .single()

  if (profile?.role !== 'operator') {
    return { success: false, error: 'Only operators can manage schedules.' }
  }
  if (profile.verification_status === 'suspended') {
    return { success: false, error: 'Your operator account is temporarily suspended.' }
  }

  // Extract and validate driver_id server-side
  const rawDriverId = (formData.get('driver_id') as string || formData.get('default_driver_id') as string)?.trim() || null
  const { driverId, error: driverValidationError } = await validateDriverId(supabase, rawDriverId, user.id)
  if (driverValidationError) {
    return { success: false, error: driverValidationError }
  }

  // Case 1: Update existing schedule run
  const schedule_id = (formData.get('schedule_id') as string)?.trim() || null
  if (schedule_id) {
    if (!UUID_REGEX.test(schedule_id)) {
      return { success: false, error: 'Invalid schedule ID.' }
    }

    const { data: existingSchedule, error: schedError } = await supabase
      .from('schedules')
      .select('id, vehicle_id, template_id, status, vehicles(owner_id)')
      .eq('id', schedule_id)
      .is('deleted_at', null)
      .single()

    if (schedError || !existingSchedule) {
      return { success: false, error: 'Schedule not found.' }
    }

    if (existingSchedule.status === 'completed' || existingSchedule.status === 'cancelled') {
      return { success: false, error: 'Cannot update a completed or cancelled schedule.' }
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if ((existingSchedule.vehicles as any)?.owner_id !== user.id) {
      return { success: false, error: 'You can only update schedules for your own vehicles.' }
    }

    const nowIso = new Date().toISOString()
    const updatePayload: Record<string, unknown> = {
      driver_id: driverId,
      updated_at: nowIso,
    }

    const total_seats_str = formData.get('total_seats') as string | null
    if (total_seats_str) {
      const ts = parseInt(total_seats_str, 10)
      if (!isNaN(ts) && ts > 0) updatePayload.total_seats = ts
    }

    const base_fare_str = formData.get('base_fare') as string | null
    if (base_fare_str) {
      const bf = parseFloat(base_fare_str)
      if (!isNaN(bf) && bf >= 0) updatePayload.base_fare = bf
    }

    const depInput = (formData.get('departure_time') as string)?.trim()
    if (depInput && !isNaN(new Date(depInput).getTime())) {
      updatePayload.departure_time = new Date(depInput).toISOString()
    }

    const arrInput = (formData.get('arrival_time') as string)?.trim()
    if (arrInput && !isNaN(new Date(arrInput).getTime())) {
      updatePayload.arrival_time = new Date(arrInput).toISOString()
    }

    const { error: updateError } = await supabase
      .from('schedules')
      .update(updatePayload)
      .eq('id', schedule_id)

    if (updateError) {
      return { success: false, error: getSafeErrorMessage(updateError, 'Failed to update schedule. Please try again.', 'upsertSchedule:update') }
    }

    // If this schedule is part of a recurring series, propagate driver assignment
    // to sibling upcoming runs and sync template default_driver_id
    if (existingSchedule.template_id) {
      const horizonLookback = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
      await supabase
        .from('schedules')
        .update({
          driver_id: driverId,
          updated_at: nowIso
        })
        .eq('template_id', existingSchedule.template_id)
        .eq('status', 'scheduled')
        .is('deleted_at', null)
        .gte('departure_time', horizonLookback)

      await supabase
        .from('recurring_schedule_templates')
        .update({
          default_driver_id: driverId,
          updated_at: nowIso
        })
        .eq('id', existingSchedule.template_id)
        .is('deleted_at', null)
    }

    try {
      revalidatePath('/operator/fleet')
      revalidatePath('/operator')
    } catch {
      // Graceful fallback when invoked outside Next.js request context (e.g. during integration tests)
    }

    return { success: true }
  }

  const vehicle_id = formData.get('vehicle_id') as string
  const route_id = formData.get('route_id') as string
  const total_seats_str = formData.get('total_seats') as string
  const station_times_str = formData.get('station_times') as string | null
  const departure_time_input = (formData.get('departure_time') as string)?.trim()
  const arrival_time_input = (formData.get('arrival_time') as string)?.trim()
  const base_fare_str = formData.get('base_fare') as string | null

  if (!vehicle_id || !route_id || !total_seats_str) {
    return { success: false, error: 'All required fields must be filled.' }
  }

  const { data: vehicle, error: vehError } = await supabase
    .from('vehicles')
    .select('owner_id, capacity_seats')
    .eq('id', vehicle_id)
    .is('deleted_at', null)
    .single()

  if (vehError || !vehicle || vehicle.owner_id !== user.id) {
    return { success: false, error: 'You can only create schedules for your own vehicles.' }
  }

  if (!UUID_REGEX.test(route_id)) {
    return { success: false, error: 'Invalid route ID.' }
  }

  const { data: route, error: routeError } = await supabase
    .from('routes')
    .select('id, owner_id, is_active')
    .eq('id', route_id)
    .is('deleted_at', null)
    .single()

  if (routeError || !route) {
    return { success: false, error: 'Route not found.' }
  }

  if (route.owner_id && route.owner_id !== user.id) {
    return { success: false, error: 'You do not have permission to use this route.' }
  }

  const total_seats = parseInt(total_seats_str)
  if (isNaN(total_seats) || total_seats < 1 || total_seats > vehicle.capacity_seats) {
    return { success: false, error: `Total seats must be between 1 and ${vehicle.capacity_seats}.` }
  }

  // Case 2: Daily schedule form with station_times
  if (station_times_str) {
    let station_times: Array<{ name: string; stop_order: number; time: string }>
    try {
      station_times = JSON.parse(station_times_str)
    } catch {
      return { success: false, error: 'Invalid station times data.' }
    }

    if (!Array.isArray(station_times) || station_times.length < 2) {
      return { success: false, error: 'At least origin and destination times are required.' }
    }

    for (let i = 0; i < station_times.length; i++) {
      const st = station_times[i]
      const isEndpoint = i === 0 || i === station_times.length - 1
      const rawTime = String(st?.time || '').trim()
      if (!rawTime) {
        if (isEndpoint) {
          return { success: false, error: `Please provide a valid time (HH:MM) for "${st.name}".` }
        }
        st.time = ''
        continue
      }
      if (!/^\d{1,2}:\d{2}$/.test(rawTime)) {
        return { success: false, error: `Please provide a valid time (HH:MM) for "${st.name}".` }
      }
      const [h, m] = rawTime.split(':').map(Number)
      if (h < 0 || h > 23 || m < 0 || m > 59) {
        return { success: false, error: `Station time for "${st.name}" must be between 00:00 and 23:59.` }
      }
      st.time = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
    }

    const originTime = station_times[0].time
    const destTime = station_times[station_times.length - 1].time

    const todayStr = new Date().toISOString().split('T')[0]
    const departureDate = new Date(`${todayStr}T${originTime}:00`)
    let arrivalDate = new Date(`${todayStr}T${destTime}:00`)
    if (arrivalDate <= departureDate) {
      arrivalDate = new Date(arrivalDate.getTime() + 24 * 60 * 60 * 1000)
    }
    const estimated_duration_mins = Math.round((arrivalDate.getTime() - departureDate.getTime()) / 60000)

    // Insert recurring template with default_driver_id
    const { data: newTemplate, error: insertError } = await supabase
      .from('recurring_schedule_templates')
      .insert({
        operator_id: user.id,
        vehicle_id,
        route_id,
        default_driver_id: driverId,
        departure_time: `${originTime}:00`,
        estimated_duration_mins,
        days_of_week: [0, 1, 2, 3, 4, 5, 6],
        base_fare: base_fare_str ? parseFloat(base_fare_str) : 0,
        total_seats,
        station_times,
      })
      .select()
      .single()

    if (insertError) {
      return { success: false, error: getSafeErrorMessage(insertError, 'Failed to create daily schedule rule. Please try again.', 'upsertSchedule:template') }
    }

    // Trigger rolling schedule generator (propagates default_driver_id to schedules.driver_id)
    await supabase.rpc('generate_rolling_schedules', { p_days_ahead: 14 })

    // Also persist directly into schedules if departure_time timestamp was explicitly provided
    if (departure_time_input && departure_time_input.includes('T')) {
      const depDate = new Date(departure_time_input)
      const arrDate = arrival_time_input ? new Date(arrival_time_input) : new Date(depDate.getTime() + estimated_duration_mins * 60000)
      await supabase
        .from('schedules')
        .insert({
          template_id: newTemplate.id,
          vehicle_id,
          route_id,
          driver_id: driverId,
          departure_time: depDate.toISOString(),
          arrival_time: arrDate.toISOString(),
          total_seats,
          available_seats: total_seats,
          base_fare: base_fare_str ? parseFloat(base_fare_str) : 0,
          status: 'scheduled',
          station_times,
        })
    }

    try {
      revalidatePath('/operator/fleet')
      revalidatePath('/operator')
    } catch {
      // Graceful fallback outside Next.js request context
    }
    return { success: true, template: newTemplate }
  }

  // Case 3: Direct single schedule insertion
  if (!departure_time_input) {
    return { success: false, error: 'Departure time or station times must be provided.' }
  }

  const departureDate = new Date(departure_time_input)
  if (isNaN(departureDate.getTime())) {
    return { success: false, error: 'Invalid departure time.' }
  }

  let arrivalDate: Date
  if (arrival_time_input) {
    arrivalDate = new Date(arrival_time_input)
    if (isNaN(arrivalDate.getTime()) || arrivalDate <= departureDate) {
      return { success: false, error: 'Arrival time must be after departure time.' }
    }
  } else {
    arrivalDate = new Date(departureDate.getTime() + 120 * 60000)
  }

  const base_fare = base_fare_str ? parseFloat(base_fare_str) : 0

  const { data: schedule, error: schedInsertError } = await supabase
    .from('schedules')
    .insert({
      vehicle_id,
      route_id,
      driver_id: driverId,
      departure_time: departureDate.toISOString(),
      arrival_time: arrivalDate.toISOString(),
      total_seats,
      available_seats: total_seats,
      base_fare,
      status: 'scheduled',
    })
    .select()
    .single()

  if (schedInsertError) {
    return { success: false, error: getSafeErrorMessage(schedInsertError, 'Failed to create schedule. Please try again.', 'upsertSchedule:insert') }
  }

  try {
    revalidatePath('/operator/fleet')
    revalidatePath('/operator')
  } catch {
    // Graceful fallback outside Next.js request context
  }
  return { success: true, schedule }
}

/**
 * Assign or unassign a verified driver to a specific departure run schedule.
 */
export async function assignDriverToSchedule(
  scheduleId: string,
  driverId: string | null,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  clientOverride?: SupabaseClient<any, any, any>
) {
  const supabase = clientOverride || await createClient()

  // 1. Identity & role check
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    return { success: false, error: 'You must be logged in.' }
  }

  const { data: profile } = await supabase
    .from('users')
    .select('role, verification_status')
    .eq('id', user.id)
    .single()

  if (profile?.role !== 'operator') {
    return { success: false, error: 'Only operators can assign drivers to schedules.' }
  }
  if (profile.verification_status === 'suspended') {
    return { success: false, error: 'Your operator account is temporarily suspended.' }
  }

  // 2. Validate scheduleId
  if (!scheduleId || !UUID_REGEX.test(scheduleId)) {
    return { success: false, error: 'Invalid schedule ID.' }
  }

  // 3. Verify vehicle ownership & template association
  const { data: schedule, error: schedError } = await supabase
    .from('schedules')
    .select('id, vehicle_id, template_id, status, vehicles(owner_id)')
    .eq('id', scheduleId)
    .is('deleted_at', null)
    .single()

  if (schedError || !schedule) {
    return { success: false, error: 'Schedule not found.' }
  }

  if (schedule.status === 'completed' || schedule.status === 'cancelled') {
    return { success: false, error: 'Cannot reassign driver for a completed or cancelled schedule.' }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const vehicleOwnerId = (schedule.vehicles as any)?.owner_id
  if (vehicleOwnerId !== user.id) {
    return { success: false, error: 'You can only assign drivers to schedules for your own vehicles.' }
  }

  // 4. Validate driver ID belongs to this operator
  const { driverId: validatedDriverId, error: driverError } = await validateDriverId(supabase, driverId, user.id)
  if (driverError) {
    return { success: false, error: driverError }
  }

  // 5. Update schedules table
  const nowIso = new Date().toISOString()
  const { error: updateError } = await supabase
    .from('schedules')
    .update({
      driver_id: validatedDriverId,
      updated_at: nowIso
    })
    .eq('id', scheduleId)

  if (updateError) {
    return { success: false, error: getSafeErrorMessage(updateError, 'Failed to assign driver. Please try again.', 'assignDriverToSchedule') }
  }

  // If this schedule is part of a recurring template series, also synchronize sibling upcoming
  // scheduled runs and update default_driver_id on the template so the entire series stays in sync
  if (schedule.template_id) {
    const horizonLookback = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
    await supabase
      .from('schedules')
      .update({
        driver_id: validatedDriverId,
        updated_at: nowIso
      })
      .eq('template_id', schedule.template_id)
      .eq('status', 'scheduled')
      .is('deleted_at', null)
      .gte('departure_time', horizonLookback)

    await supabase
      .from('recurring_schedule_templates')
      .update({
        default_driver_id: validatedDriverId,
        updated_at: nowIso
      })
      .eq('id', schedule.template_id)
      .is('deleted_at', null)
  }

  try {
    revalidatePath('/operator/fleet')
    revalidatePath('/operator')
  } catch {
    // Graceful fallback when invoked outside Next.js request context (e.g. during integration tests)
  }

  return { success: true }
}

/**
 * Assign or unassign a default driver to a recurring schedule template.
 */
export async function assignDriverToTemplate(
  templateId: string,
  driverId: string | null,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  clientOverride?: SupabaseClient<any, any, any>
) {
  const supabase = clientOverride || await createClient()

  // 1. Identity & role check
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    return { success: false, error: 'You must be logged in.' }
  }

  const { data: profile } = await supabase
    .from('users')
    .select('role, verification_status')
    .eq('id', user.id)
    .single()

  if (profile?.role !== 'operator') {
    return { success: false, error: 'Only operators can assign drivers to templates.' }
  }
  if (profile.verification_status === 'suspended') {
    return { success: false, error: 'Your operator account is temporarily suspended.' }
  }

  // 2. Validate templateId
  if (!templateId || !UUID_REGEX.test(templateId)) {
    return { success: false, error: 'Invalid template ID.' }
  }

  // 3. Verify template ownership
  const { data: template, error: tmplError } = await supabase
    .from('recurring_schedule_templates')
    .select('id, operator_id')
    .eq('id', templateId)
    .is('deleted_at', null)
    .single()

  if (tmplError || !template) {
    return { success: false, error: 'Template not found.' }
  }

  if (template.operator_id !== user.id) {
    return { success: false, error: 'You can only configure templates you own.' }
  }

  // 4. Validate driver ID belongs to this operator
  const { driverId: validatedDriverId, error: driverError } = await validateDriverId(supabase, driverId, user.id)
  if (driverError) {
    return { success: false, error: driverError }
  }

  // 5. Update template table
  const nowIso = new Date().toISOString()
  const { error: updateError } = await supabase
    .from('recurring_schedule_templates')
    .update({
      default_driver_id: validatedDriverId,
      updated_at: nowIso
    })
    .eq('id', templateId)
    .eq('operator_id', user.id)

  if (updateError) {
    return { success: false, error: getSafeErrorMessage(updateError, 'Failed to assign driver to template. Please try again.', 'assignDriverToTemplate') }
  }

  // 6. Propagate driver assignment to all future scheduled departures generated from this template
  const horizonLookback = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  await supabase
    .from('schedules')
    .update({
      driver_id: validatedDriverId,
      updated_at: nowIso
    })
    .eq('template_id', templateId)
    .eq('status', 'scheduled')
    .is('deleted_at', null)
    .gte('departure_time', horizonLookback)

  try {
    revalidatePath('/operator/fleet')
    revalidatePath('/operator')
  } catch {
    // Graceful fallback when invoked outside Next.js request context (e.g. during integration tests)
  }

  return { success: true }
}

/**
 * Creates a recurring schedule template and immediately invokes rolling generation (14 days ahead).
 */
export async function createRecurringScheduleTemplate(
  formData: FormData,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  clientOverride?: SupabaseClient<any, any, any>
) {
  const supabase = clientOverride || await createClient()

  // 1. Identity & role check
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    return { success: false, error: 'You must be logged in.' }
  }

  const { data: profile } = await supabase
    .from('users')
    .select('role, verification_status')
    .eq('id', user.id)
    .single()

  if (profile?.role !== 'operator') {
    return { success: false, error: 'Only operators can manage recurring schedule templates.' }
  }
  if (profile.verification_status === 'suspended') {
    return { success: false, error: 'Your operator account is temporarily suspended.' }
  }

  // 2. Extract inputs
  const vehicle_id = (formData.get('vehicle_id') as string)?.trim()
  const route_id = (formData.get('route_id') as string)?.trim()
  let departure_time = (formData.get('departure_time') as string)?.trim()
  const estimated_duration_mins_str = formData.get('estimated_duration_mins') as string
  const base_fare_str = formData.get('base_fare') as string
  const total_seats_str = formData.get('total_seats') as string

  // Driver validation
  const rawDriverId = (formData.get('default_driver_id') as string || formData.get('driver_id') as string)?.trim() || null
  const { driverId: default_driver_id, error: driverValidationError } = await validateDriverId(supabase, rawDriverId, user.id)
  if (driverValidationError) {
    return { success: false, error: driverValidationError }
  }

  // Extract days of week (array of integers 0-6)
  let days_of_week: number[] = []
  const rawDays = formData.getAll('days_of_week')
  if (rawDays.length > 1 || (rawDays.length === 1 && !String(rawDays[0]).includes('[') && !String(rawDays[0]).includes(','))) {
    days_of_week = rawDays
      .map(d => parseInt(String(d)))
      .filter(d => !isNaN(d) && d >= 0 && d <= 6)
  } else if (rawDays.length === 1) {
    const daysStr = String(rawDays[0]).trim()
    try {
      const parsed = JSON.parse(daysStr)
      if (Array.isArray(parsed)) {
        days_of_week = parsed.map(Number).filter(d => !isNaN(d) && d >= 0 && d <= 6)
      }
    } catch {
      days_of_week = daysStr
        .replace(/[\[\]]/g, '')
        .split(',')
        .map(s => parseInt(s.trim()))
        .filter(d => !isNaN(d) && d >= 0 && d <= 6)
    }
  }

  // Fallback if none selected: default to all days
  if (days_of_week.length === 0) {
    return { success: false, error: 'Please select at least one day of the week for the recurring schedule.' }
  }

  // Sort and remove duplicates
  days_of_week = Array.from(new Set(days_of_week)).sort((a, b) => a - b)

  // 3. Validation
  if (!vehicle_id || !route_id || !departure_time || !estimated_duration_mins_str || !base_fare_str || !total_seats_str) {
    return { success: false, error: 'All required fields must be provided.' }
  }

  // Normalize departure_time format (HH:MM or HH:MM:SS) with proper zero-padding and range validation
  if (/^\d{1,2}:\d{2}$/.test(departure_time)) {
    const [h, m] = departure_time.split(':')
    const hourNum = parseInt(h, 10)
    const minNum = parseInt(m, 10)
    if (hourNum < 0 || hourNum > 23 || minNum < 0 || minNum > 59) {
      return { success: false, error: 'Departure time must be a valid time between 00:00 and 23:59.' }
    }
    departure_time = `${h.padStart(2, '0')}:${m}:00`
  } else if (/^\d{1,2}:\d{2}:\d{2}$/.test(departure_time)) {
    const [h, m, s] = departure_time.split(':')
    const hourNum = parseInt(h, 10)
    const minNum = parseInt(m, 10)
    const secNum = parseInt(s, 10)
    if (hourNum < 0 || hourNum > 23 || minNum < 0 || minNum > 59 || secNum < 0 || secNum > 59) {
      return { success: false, error: 'Departure time must be a valid time between 00:00:00 and 23:59:59.' }
    }
    departure_time = `${h.padStart(2, '0')}:${m}:${s}`
  } else {
    return { success: false, error: 'Departure time must be in HH:MM format.' }
  }

  const estimated_duration_mins = parseInt(estimated_duration_mins_str)
  if (isNaN(estimated_duration_mins) || estimated_duration_mins <= 0) {
    return { success: false, error: 'Estimated duration must be a positive number of minutes.' }
  }

  const base_fare = parseFloat(base_fare_str)
  if (isNaN(base_fare) || base_fare < 0) {
    return { success: false, error: 'Base fare must be greater than or equal to 0.' }
  }

  // 4. Verify vehicle ownership & non-deleted status
  const { data: vehicle, error: vehicleError } = await supabase
    .from('vehicles')
    .select('owner_id, capacity_seats')
    .eq('id', vehicle_id)
    .is('deleted_at', null)
    .single()

  if (vehicleError || !vehicle || vehicle.owner_id !== user.id) {
    return { success: false, error: 'You can only configure templates for vehicles you own.' }
  }

  if (!UUID_REGEX.test(route_id)) {
    return { success: false, error: 'Invalid route ID.' }
  }

  const { data: route, error: routeError } = await supabase
    .from('routes')
    .select('id, owner_id, is_active')
    .eq('id', route_id)
    .is('deleted_at', null)
    .single()

  if (routeError || !route) {
    return { success: false, error: 'Route not found.' }
  }

  if (route.owner_id && route.owner_id !== user.id) {
    return { success: false, error: 'You do not have permission to use this route.' }
  }

  const total_seats = parseInt(total_seats_str)
  if (isNaN(total_seats) || total_seats < 1 || total_seats > vehicle.capacity_seats) {
    return { success: false, error: `Total seats must be between 1 and vehicle capacity (${vehicle.capacity_seats}).` }
  }

  // Optional station_times
  const station_times_str = formData.get('station_times') as string | null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let station_times: any = null
  if (station_times_str) {
    try {
      const parsed = JSON.parse(station_times_str)
      if (Array.isArray(parsed)) {
        for (let i = 0; i < parsed.length; i++) {
          const st = parsed[i]
          const isEndpoint = i === 0 || i === parsed.length - 1
          const rawTime = String(st?.time || '').trim()
          if (!rawTime) {
            if (isEndpoint) {
              return { success: false, error: `Please enter a valid time for "${st.name}".` }
            }
            st.time = ''
            continue
          }
          if (!/^\d{1,2}:\d{2}$/.test(rawTime)) {
            return { success: false, error: `Invalid station time format for "${st.name}".` }
          }
          const [h, m] = rawTime.split(':').map(Number)
          if (h < 0 || h > 23 || m < 0 || m > 59) {
            return { success: false, error: `Station time for "${st.name}" must be between 00:00 and 23:59.` }
          }
          st.time = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
        }
        station_times = parsed
      }
    } catch {
      // ignore
    }
  }

  // 5. Insert into recurring_schedule_templates
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const templatePayload: Record<string, any> = {
    operator_id: user.id,
    vehicle_id,
    route_id,
    departure_time,
    estimated_duration_mins,
    days_of_week,
    base_fare,
    total_seats,
    default_driver_id,
    is_paused: false,
  }
  if (station_times) {
    templatePayload.station_times = station_times
  }

  const { data: template, error: insertError } = await supabase
    .from('recurring_schedule_templates')
    .insert(templatePayload)
    .select()
    .single()

  if (insertError) {
    if (insertError.code === '23505') {
      return { success: false, error: 'A recurring schedule template for this vehicle, route, and departure time already exists.' }
    }
    return { success: false, error: getSafeErrorMessage(insertError, 'Failed to create schedule template. Please try again.', 'createRecurringScheduleTemplate') }
  }

  // 6. Materialize rolling horizon departures (14 days ahead)
  const { error: rpcError } = await supabase.rpc('generate_rolling_schedules', { p_days_ahead: 14 })
  if (rpcError) {
    console.error('generate_rolling_schedules warning:', rpcError)
  }

  try {
    revalidatePath('/operator/fleet')
    revalidatePath('/operator')
  } catch {
    // Graceful fallback outside Next.js request context
  }
  return { success: true, template }
}

/**
 * Updates station/departure/arrival times for a recurring schedule template or a single schedule run.
 * When updating a template (or a run with applyToSeries=true), atomically updates all already
 * scheduled non-finalized runs (scheduled, boarding, paused) belonging to that template in IST.
 */
export async function updateScheduleTimes(payload: {
  scheduleId?: string | null
  templateId?: string | null
  stationTimes: Array<{ name: string; stop_order: number; time: string }>
  applyToSeries?: boolean
}) {
  const scheduleId = payload.scheduleId?.trim() || null
  const templateId = payload.templateId?.trim() || null

  if (!scheduleId && !templateId) {
    return { success: false, error: 'A schedule or recurring template is required.' }
  }
  if (scheduleId && !UUID_REGEX.test(scheduleId)) {
    return { success: false, error: 'Invalid schedule ID.' }
  }
  if (templateId && !UUID_REGEX.test(templateId)) {
    return { success: false, error: 'Invalid template ID.' }
  }

  if (!Array.isArray(payload.stationTimes) || payload.stationTimes.length < 2) {
    return { success: false, error: 'At least origin and destination times are required.' }
  }

  const normalizedTimes: Array<{ name: string; stop_order: number; time: string }> = []
  for (let i = 0; i < payload.stationTimes.length; i++) {
    const st = payload.stationTimes[i]
    const cleanName = sanitizePlainText(st?.name, 100) || `Stop ${i + 1}`
    const isEndpoint = i === 0 || i === payload.stationTimes.length - 1
    const rawTime = String(st?.time || '').trim()
    if (!rawTime) {
      if (isEndpoint) {
        return { success: false, error: `Please enter a valid time (HH:MM) for "${cleanName}".` }
      }
      normalizedTimes.push({
        name: cleanName,
        stop_order: typeof st.stop_order === 'number' ? st.stop_order : i,
        time: '',
      })
      continue
    }
    if (!/^\d{1,2}:\d{2}$/.test(rawTime)) {
      return { success: false, error: `Please enter a valid time (HH:MM) for "${cleanName}".` }
    }
    const [h, m] = rawTime.split(':').map(Number)
    if (h < 0 || h > 23 || m < 0 || m > 59) {
      return { success: false, error: `Time for "${cleanName}" must be between 00:00 and 23:59.` }
    }
    normalizedTimes.push({
      name: cleanName,
      stop_order: typeof st.stop_order === 'number' ? st.stop_order : i,
      time: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
    })
  }

  const supabase = await createClient()
  const { user, error: authErr } = await requireOperator(supabase)
  if (!user || authErr) {
    return { success: false, error: authErr || 'You must be logged in.' }
  }

  const { data: rpcData, error: rpcError } = await supabase.rpc('operator_update_schedule_times', {
    p_schedule_id: scheduleId || undefined,
    p_template_id: templateId || undefined,
    p_station_times: normalizedTimes as unknown as Json,
    p_apply_to_series: payload.applyToSeries !== false,
  })

  if (rpcError) {
    return {
      success: false,
      error: getSafeErrorMessage(
        rpcError,
        'Failed to update schedule times. Please try again.',
        'updateScheduleTimes:rpc'
      ),
    }
  }

  const result = rpcData as {
    success?: boolean
    error?: string
    message?: string
    updated_runs?: number
    updated_template?: boolean
  } | null

  if (!result?.success) {
    return {
      success: false,
      error: result?.error || 'Failed to update schedule times. Please try again.',
    }
  }

  updateTag('schedules')
  revalidatePath('/operator/fleet')
  revalidatePath('/operator')
  revalidatePath('/')
  return {
    success: true,
    updatedRuns: result.updated_runs ?? 0,
    updatedTemplate: Boolean(result.updated_template),
    message: result.message || 'Schedule times updated successfully.',
  }
}

/**
 * Replaces the assigned bus on a selected schedule (scheduled, boarding, or paused)
 * with another bus owned by the calling operator, preserving booked seats and notifying
 * all booked passengers (pending/approved) with the new bus name and registration number.
 */
export async function changeScheduleBus(payload: {
  scheduleId: string
  newVehicleId: string
  reason?: string
}) {
  const scheduleId = payload.scheduleId?.trim() || ''
  const newVehicleId = payload.newVehicleId?.trim() || ''
  const cleanReason = payload.reason ? sanitizePlainText(payload.reason, 200) : undefined

  if (!scheduleId || !UUID_REGEX.test(scheduleId)) {
    return { success: false, error: 'Invalid schedule ID.' }
  }
  if (!newVehicleId || !UUID_REGEX.test(newVehicleId)) {
    return { success: false, error: 'Please select a valid replacement bus.' }
  }

  const supabase = await createClient()
  const { user, error: authErr } = await requireOperator(supabase)
  if (!user || authErr) {
    return { success: false, error: authErr || 'You must be logged in.' }
  }

  const { data: rpcData, error: rpcError } = await supabase.rpc('operator_change_schedule_bus', {
    p_schedule_id: scheduleId,
    p_new_vehicle_id: newVehicleId,
    p_reason: cleanReason || undefined,
  })

  if (rpcError) {
    return {
      success: false,
      error: getSafeErrorMessage(
        rpcError,
        'Failed to change bus for this schedule. Please try again.',
        'changeScheduleBus:rpc'
      ),
    }
  }

  const result = rpcData as {
    success?: boolean
    error?: string
    message?: string
    notified_count?: number
    new_vehicle_id?: string
    new_vehicle_name?: string
    new_vehicle_registration?: string | null
  } | null

  if (!result?.success) {
    return {
      success: false,
      error: result?.error || 'Failed to change bus for this schedule. Please try again.',
    }
  }

  updateTag('schedules')
  revalidatePath('/operator/fleet')
  revalidatePath('/operator')
  revalidatePath('/bookings')
  revalidatePath('/')
  return {
    success: true,
    notifiedCount: result.notified_count ?? 0,
    newVehicleId: result.new_vehicle_id,
    newVehicleName: result.new_vehicle_name,
    newVehicleRegistration: result.new_vehicle_registration ?? null,
    message: result.message || 'Bus updated and booked passengers notified.',
  }
}

/**
 * Toggles template pause/active status.
 */
export async function toggleTemplateStatus(templateId: string, isPaused?: boolean, pauseReason?: string) {
  if (!UUID_REGEX.test(templateId || '')) {
    return { success: false, error: 'Invalid schedule template ID.' }
  }
  const supabase = await createClient()

  const { user, error: authErr } = await requireOperator(supabase)
  if (!user || authErr) {
    return { success: false, error: authErr || 'You must be logged in.' }
  }

  // Verify ownership
  const { data: existing, error: fetchError } = await supabase
    .from('recurring_schedule_templates')
    .select('id, operator_id, is_paused')
    .eq('id', templateId)
    .is('deleted_at', null)
    .single()

  if (fetchError || !existing || existing.operator_id !== user.id) {
    return { success: false, error: 'Template not found or unauthorized.' }
  }

  const nextPausedState = typeof isPaused === 'boolean' ? isPaused : !existing.is_paused

  const { error: updateError } = await supabase
    .from('recurring_schedule_templates')
    .update({
      is_paused: nextPausedState,
      pause_reason: nextPausedState ? (pauseReason || 'Suspended by operator') : null,
      paused_until: null,
      updated_at: new Date().toISOString()
    })
    .eq('id', templateId)
    .eq('operator_id', user.id)

  if (updateError) {
    return { success: false, error: getSafeErrorMessage(updateError, 'Failed to update template status. Please try again.', 'toggleTemplateStatus') }
  }

  // If resuming, materialize schedules
  if (!nextPausedState) {
    await supabase.rpc('generate_rolling_schedules', { p_days_ahead: 14 })
  }

  revalidatePath('/operator/fleet')
  return { success: true, is_paused: nextPausedState }
}

/**
 * Soft deletes a recurring schedule template.
 */
export async function deleteRecurringScheduleTemplate(templateId: string) {
  if (!UUID_REGEX.test(templateId || '')) {
    return { success: false, error: 'Invalid schedule template ID.' }
  }
  const supabase = await createClient()

  const { user, error: authErr } = await requireOperator(supabase)
  if (!user || authErr) {
    return { success: false, error: authErr || 'You must be logged in.' }
  }

  // Verify ownership
  const { data: existing, error: fetchError } = await supabase
    .from('recurring_schedule_templates')
    .select('id, operator_id')
    .eq('id', templateId)
    .is('deleted_at', null)
    .single()

  if (fetchError || !existing || existing.operator_id !== user.id) {
    return { success: false, error: 'Template not found or unauthorized.' }
  }

  const { error: updateError } = await supabase
    .from('recurring_schedule_templates')
    .update({
      deleted_at: new Date().toISOString()
    })
    .eq('id', templateId)
    .eq('operator_id', user.id)

  if (updateError) {
    return { success: false, error: getSafeErrorMessage(updateError, 'Failed to delete schedule template. Please try again.', 'deleteRecurringScheduleTemplate') }
  }

  revalidatePath('/operator/fleet')
  return { success: true }
}

/**
 * Pauses a specific schedule departure run.
 * Sets status to 'paused', records pause_reason, cancelled_at, and cancelled_by.
 * Optionally creates an active public broadcast alert.
 */
export async function pauseScheduleRun(
  scheduleId: string,
  pauseReason: string,
  createBroadcast: boolean = false,
  customBroadcastMessage?: string
) {
  if (!UUID_REGEX.test(scheduleId || '')) {
    return { success: false, error: 'Invalid schedule ID.' }
  }
  const supabase = await createClient()

  const { user, error: authErr } = await requireOperator(supabase)
  if (!user || authErr) {
    return { success: false, error: authErr || 'You must be logged in.' }
  }

  // 1. Fetch schedule and verify vehicle ownership
  const { data: schedule, error: schedError } = await supabase
    .from('schedules')
    .select(`
      id,
      vehicle_id,
      route_id,
      departure_time,
      arrival_time,
      status,
      vehicles ( owner_id, name ),
      routes (
        origin:locations!routes_origin_id_fkey ( name ),
        destination:locations!routes_destination_id_fkey ( name )
      )
    `)
    .eq('id', scheduleId)
    .is('deleted_at', null)
    .single()

  if (schedError || !schedule) {
    return { success: false, error: 'Schedule not found.' }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const vehicleData = schedule.vehicles as any
  if (vehicleData?.owner_id !== user.id) {
    return { success: false, error: 'Unauthorized: You do not own this vehicle or schedule.' }
  }

  if (schedule.status === 'completed' || schedule.status === 'cancelled') {
    return { success: false, error: `Cannot pause a departure that is already ${schedule.status}.` }
  }

  const reason = pauseReason?.trim() || 'Service temporarily paused by operator'

  // 2. Update schedule status to paused
  const { error: updateError } = await supabase
    .from('schedules')
    .update({
      status: 'paused',
      pause_reason: reason,
      cancelled_at: new Date().toISOString(),
      cancelled_by: user.id,
      updated_at: new Date().toISOString()
    })
    .eq('id', scheduleId)

  if (updateError) {
    return { success: false, error: getSafeErrorMessage(updateError, 'Failed to pause schedule. Please try again.', 'pauseScheduleRun') }
  }

  // 3. Create broadcast notification if requested
  if (createBroadcast) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const routeData = schedule.routes as any
    const originName = routeData?.origin?.name || 'Origin'
    const destName = routeData?.destination?.name || 'Destination'
    const depDate = schedule.departure_time ? new Date(schedule.departure_time) : null
    const formattedTime = depDate ? depDate.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : ''

    const title = `Service Suspended: ${originName} → ${destName}${formattedTime ? ` (${formattedTime})` : ''}`
    const message = customBroadcastMessage?.trim() || reason

    const { error: broadcastError } = await supabase
      .from('broadcast_notifications')
      .insert({
        operator_id: user.id,
        route_id: schedule.route_id,
        vehicle_id: schedule.vehicle_id,
        schedule_id: scheduleId,
        alert_type: 'service_disruption',
        severity: 'warning',
        title,
        message,
        is_active: true,
        starts_at: new Date().toISOString(),
        expires_at: schedule.arrival_time || null
      })

    if (broadcastError) {
      console.error('Warning: Failed to create broadcast notification:', broadcastError)
    }
  }

  updateTag('broadcasts')
  revalidatePath('/operator/fleet')
  revalidatePath('/')
  revalidatePath('/bookings')
  return { success: true }
}

/**
 * Resumes a previously paused schedule run.
 * Sets status to 'scheduled', clears pause_reason and cancellation fields.
 * Deactivates any associated broadcast notifications.
 */
export async function resumeScheduleRun(scheduleId: string) {
  if (!UUID_REGEX.test(scheduleId || '')) {
    return { success: false, error: 'Invalid schedule ID.' }
  }
  const supabase = await createClient()

  const { user, error: authErr } = await requireOperator(supabase)
  if (!user || authErr) {
    return { success: false, error: authErr || 'You must be logged in.' }
  }

  // 1. Fetch schedule and verify ownership
  const { data: schedule, error: schedError } = await supabase
    .from('schedules')
    .select(`
      id,
      status,
      vehicles ( owner_id )
    `)
    .eq('id', scheduleId)
    .is('deleted_at', null)
    .single()

  if (schedError || !schedule) {
    return { success: false, error: 'Schedule not found.' }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const vehicleData = schedule.vehicles as any
  if (vehicleData?.owner_id !== user.id) {
    return { success: false, error: 'Unauthorized: You do not own this vehicle or schedule.' }
  }

  // 2. Restore schedule status
  const { error: updateError } = await supabase
    .from('schedules')
    .update({
      status: 'scheduled',
      pause_reason: null,
      cancelled_at: null,
      cancelled_by: null,
      updated_at: new Date().toISOString()
    })
    .eq('id', scheduleId)

  if (updateError) {
    return { success: false, error: getSafeErrorMessage(updateError, 'Failed to resume schedule. Please try again.', 'resumeScheduleRun') }
  }

  // 3. Deactivate related broadcasts
  const { error: broadcastUpdateError } = await supabase
    .from('broadcast_notifications')
    .update({
      is_active: false,
      updated_at: new Date().toISOString()
    })
    .eq('schedule_id', scheduleId)
    .eq('operator_id', user.id)

  if (broadcastUpdateError) {
    console.error('Warning: Failed to deactivate broadcast notifications:', broadcastUpdateError)
  }

  updateTag('broadcasts')
  revalidatePath('/operator/fleet')
  revalidatePath('/')
  revalidatePath('/bookings')
  return { success: true }
}

/**
 * Triggers rolling schedule generation for next 14 days manually.
 */
export async function triggerRollingSchedules() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return { success: false, error: 'You must be logged in.' }
  }

  const { data, error } = await supabase.rpc('generate_rolling_schedules', { p_days_ahead: 14 })
  if (error) {
    return { success: false, error: getSafeErrorMessage(error, 'Failed to generate upcoming schedules. Please try again.', 'triggerRollingSchedules') }
  }

  updateTag('schedules')
  revalidatePath('/operator/fleet')
  return { success: true, result: data }
}

/**
 * Deletes/clears a single schedule run.
 */
export async function deleteScheduleRun(scheduleId: string) {
  if (!UUID_REGEX.test(scheduleId || '')) {
    return { success: false, error: 'Invalid schedule ID.' }
  }
  const supabase = await createClient()

  const { user, error: authErr } = await requireOperator(supabase)
  if (!user || authErr) {
    return { success: false, error: authErr || 'You must be logged in.' }
  }

  // 1. Try atomic RPC
  const { error: rpcError } = await supabase.rpc('delete_single_schedule_run', {
    p_schedule_id: scheduleId
  })

  if (!rpcError) {
    updateTag('schedules')
    revalidatePath('/operator/fleet')
    revalidatePath('/operator')
    revalidatePath('/')
    return { success: true, message: 'Schedule removed.' }
  }

  // 2. Direct update fallback (for existing databases prior to migration) — verify ownership explicitly
  const { data: schedule } = await supabase
    .from('schedules')
    .select('id, vehicles ( owner_id )')
    .eq('id', scheduleId)
    .is('deleted_at', null)
    .single()

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if (!schedule || (schedule.vehicles as any)?.owner_id !== user.id) {
    return { success: false, error: 'Unauthorized: You do not own this schedule.' }
  }

  const now = new Date().toISOString()
  const { error: updateError } = await supabase
    .from('schedules')
    .update({
      deleted_at: now,
      status: 'cancelled',
      cancelled_at: now,
      cancelled_by: user.id,
      pause_reason: 'Cancelled by operator',
      updated_at: now
    })
    .eq('id', scheduleId)

  if (updateError) {
    return { success: false, error: getSafeErrorMessage(rpcError || updateError, 'Failed to delete schedule. Please try again.', 'deleteScheduleRun') }
  }

  // Deactivate broadcast notifications attached to this schedule
  await supabase
    .from('broadcast_notifications')
    .update({
      is_active: false,
      updated_at: now
    })
    .eq('schedule_id', scheduleId)
    .eq('operator_id', user.id)

  updateTag('schedules')
  revalidatePath('/operator/fleet')
  revalidatePath('/operator')
  revalidatePath('/')
  return { success: true, message: 'Schedule removed.' }
}

/**
 * Clears/soft-deletes ALL scheduled runs for the operator's fleet.
 * When includeTemplates is true, also soft-deletes all active recurring templates
 * so runs are not automatically re-generated by the rolling schedule engine.
 */
export async function clearAllScheduledRuns(includeTemplates: boolean = false) {
  const supabase = await createClient()

  const { user, error: authErr } = await requireOperator(supabase)
  if (!user || authErr) {
    return { success: false, error: authErr || 'You must be logged in.' }
  }

  const now = new Date().toISOString()

  // 1. Get operator's vehicle IDs
  const { data: vehicles, error: vehiclesError } = await supabase
    .from('vehicles')
    .select('id')
    .eq('owner_id', user.id)
    .is('deleted_at', null)

  if (vehiclesError) {
    return {
      success: false,
      error: getSafeErrorMessage(vehiclesError, 'Failed to load fleet vehicles. Please try again.', 'clearAllScheduledRuns:vehicles'),
    }
  }

  const vehicleIds = vehicles?.map(v => v.id) || []
  let clearedRuns = false

  if (vehicleIds.length > 0) {
    // 2. Try atomic RPC
    const { error: rpcError } = await supabase.rpc('clear_operator_schedules', {
      p_vehicle_ids: vehicleIds
    })

    if (rpcError) {
      // 3. Direct update fallback
      const { error: updateError } = await supabase
        .from('schedules')
        .update({
          deleted_at: now,
          status: 'cancelled',
          cancelled_at: now,
          cancelled_by: user.id,
          pause_reason: 'Batch cleared by operator',
          updated_at: now
        })
        .in('vehicle_id', vehicleIds)
        .is('deleted_at', null)

      if (updateError) {
        return {
          success: false,
          error: getSafeErrorMessage(rpcError || updateError, 'Failed to clear scheduled runs. Please try again.', 'clearAllScheduledRuns'),
        }
      }

      // Deactivate all associated broadcast alerts for operator
      await supabase
        .from('broadcast_notifications')
        .update({
          is_active: false,
          updated_at: now
        })
        .eq('operator_id', user.id)
        .eq('is_active', true)
    }

    clearedRuns = true
  }

  if (includeTemplates) {
    const { error: tmplError } = await supabase
      .from('recurring_schedule_templates')
      .update({
        deleted_at: now,
        updated_at: now
      })
      .eq('operator_id', user.id)
      .is('deleted_at', null)

    if (tmplError) {
      return {
        success: false,
        error: getSafeErrorMessage(
          tmplError,
          clearedRuns
            ? 'Scheduled departures were cleared, but failed to delete recurring templates. Please try again.'
            : 'Failed to delete recurring templates. Please try again.',
          'clearAllScheduledRuns:templates'
        ),
      }
    }
  }

  updateTag('schedules')
  updateTag('broadcasts')
  revalidatePath('/operator/fleet')
  revalidatePath('/operator')
  revalidatePath('/')

  if (!clearedRuns && !includeTemplates) {
    return { success: true, message: 'No scheduled departures found to clear.' }
  }

  return {
    success: true,
    message: includeTemplates
      ? 'All scheduled departures and recurring templates have been deleted.'
      : 'All scheduled departures have been deleted.',
  }
}

/**
 * Soft deletes ALL recurring schedule templates owned by the operator.
 */
export async function deleteAllRecurringTemplates() {
  const supabase = await createClient()

  const { user, error: authErr } = await requireOperator(supabase)
  if (!user || authErr) {
    return { success: false, error: authErr || 'You must be logged in.' }
  }

  const now = new Date().toISOString()
  const { error: updateError } = await supabase
    .from('recurring_schedule_templates')
    .update({
      deleted_at: now,
      updated_at: now
    })
    .eq('operator_id', user.id)
    .is('deleted_at', null)

  if (updateError) {
    return {
      success: false,
      error: getSafeErrorMessage(updateError, 'Failed to delete recurring templates. Please try again.', 'deleteAllRecurringTemplates'),
    }
  }

  updateTag('schedules')
  revalidatePath('/operator/fleet')
  revalidatePath('/operator')
  return { success: true, message: 'All recurring schedule templates have been deleted.' }
}

async function requireOperator(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>
) {
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()
  if (authError || !user) {
    return { user: null, error: 'You must be logged in.' }
  }
  const { data: profile } = await supabase
    .from('users')
    .select('role, verification_status')
    .eq('id', user.id)
    .single()
  if (profile?.role !== 'operator') {
    return { user: null, error: 'Only operators can manage drivers.' }
  }
  if (profile.verification_status === 'suspended') {
    return { user: null, error: 'Your operator account is temporarily suspended.' }
  }
  return { user, error: null }
}

/**
 * Allots (or unassigns) a driver to a specific bus owned by the operator.
 * Also syncs unassigned upcoming schedules for that vehicle.
 */
export async function assignDriverToVehicle(vehicleId: string, driverId: string | null) {
  const supabase = await createClient()
  const { user, error: authErr } = await requireOperator(supabase)
  if (!user || authErr) {
    return { success: false, error: authErr || 'Unauthorized' }
  }

  if (!UUID_REGEX.test(vehicleId)) {
    return { success: false, error: 'Invalid vehicle ID.' }
  }

  const { data: vehicle } = await supabase
    .from('vehicles')
    .select('id, owner_id')
    .eq('id', vehicleId)
    .is('deleted_at', null)
    .single()

  if (!vehicle || vehicle.owner_id !== user.id) {
    return { success: false, error: 'You can only allot drivers to your own vehicles.' }
  }

  const { driverId: cleanDriverId, error: driverError } = await validateDriverId(supabase, driverId, user.id)
  if (driverError) {
    return { success: false, error: driverError }
  }

  const { error: updateVehicleError } = await supabase
    .from('vehicles')
    .update({
      assigned_driver_id: cleanDriverId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', vehicleId)
    .eq('owner_id', user.id)

  if (updateVehicleError) {
    return { success: false, error: getSafeErrorMessage(updateVehicleError, 'Failed to allot driver to this bus. Please try again.', 'assignDriverToVehicle') }
  }

  // Sync upcoming scheduled/boarding runs for this bus to match its current allotted driver
  await supabase
    .from('schedules')
    .update({
      driver_id: cleanDriverId,
      updated_at: new Date().toISOString(),
    })
    .eq('vehicle_id', vehicleId)
    .in('status', ['scheduled', 'boarding'])
    .is('deleted_at', null)

  updateTag('vehicles')
  revalidatePath('/operator/fleet')
  revalidatePath('/driver')
  return { success: true }
}

/**
 * Adds a new driver account (compatible with /driver/login mobile+PIN or email+password)
 * or promotes an existing user to the driver role.
 */
export async function addDriverAccount(formData: FormData) {
  const supabase = await createClient()
  const { user, error: authErr } = await requireOperator(supabase)
  if (!user || authErr) {
    return { success: false, error: authErr || 'Unauthorized' }
  }

  const name = (formData.get('name') as string)?.trim() || ''
  const emailRaw = (formData.get('email') as string)?.trim().toLowerCase() || ''
  const pin = (formData.get('password') as string)?.trim() || ''

  if (!name || name.length < 2) {
    return { success: false, error: 'Driver name must be at least 2 characters.' }
  }

  const phoneParsed = parseOptionalIndianPhone(formData.get('phone_number') as string)
  if (phoneParsed.error) {
    return { success: false, error: phoneParsed.error }
  }
  const normalizedPhone = phoneParsed.phone
  const tenDigits = normalizedPhone ? normalizedPhone.slice(-10) : ''

  // First try promoting if user already exists (check both email and phone so exclusivity can never be bypassed)
  const identifiersToCheck = Array.from(
    new Set([emailRaw, normalizedPhone].filter((val): val is string => Boolean(val)))
  )
  for (const lookupIdentifier of identifiersToCheck) {
    const { data: existingPromo } = await supabase.rpc('operator_promote_user_to_driver', {
      p_identifier: lookupIdentifier,
      p_name: name,
    })
    const promoResult = existingPromo as {
      success?: boolean
      code?: string
      error?: string
      user_id?: string
    } | null

    if (promoResult?.success) {
      updateTag('user-role')
      revalidatePath('/operator/fleet')
      return { success: true, driverId: promoResult.user_id }
    }

    if (promoResult?.code && promoResult.code !== 'not_found') {
      return {
        success: false,
        error: promoResult.error || 'Could not add this driver to your fleet.',
      }
    }
  }

  // Otherwise create a fresh driver account via Admin API (matches /driver/login driver.<10digits>@pathersaathi.in fallback)
  const targetEmail = emailRaw || (tenDigits ? `driver.${tenDigits}@pathersaathi.in` : '')
  if (!targetEmail) {
    return { success: false, error: 'Please provide a 10-digit mobile number or email.' }
  }

  if (!pin || pin.length < 6) {
    return { success: false, error: 'Driver PIN / password must be at least 6 characters.' }
  }

  const { emailTaken, phoneTaken } = await checkUniqueEmailAndPhone({
    email: targetEmail,
    phoneNumber: normalizedPhone,
  })
  if (emailTaken) {
    return {
      success: false,
      error: 'An account with this email already exists.',
    }
  }
  if (phoneTaken) {
    return {
      success: false,
      error: 'This phone number is already registered with another account.',
    }
  }

  const adminClient = createAdminClient()
  if (!adminClient) {
    return {
      success: false,
      error:
        'Direct driver account creation is temporarily unavailable. Ask the user to sign up first, then add them using their email or phone.',
    }
  }

  const { data: created, error: createError } = await adminClient.auth.admin.createUser({
    email: targetEmail,
    password: pin,
    email_confirm: true,
    user_metadata: {
      name,
      phone_number: normalizedPhone || undefined,
    },
  })

  if (createError || !created.user) {
    return {
      success: false,
      error: getSafeAuthErrorMessage(createError, 'Could not create driver account. Please try again.', 'addDriverAccount:createUser'),
    }
  }

  const { error: upsertError } = await adminClient.from('users').upsert(
    {
      id: created.user.id,
      name,
      email: targetEmail,
      phone_number: normalizedPhone,
      role: 'driver',
      operator_id: user.id,
      verification_status: 'verified',
    },
    { onConflict: 'id' }
  )

  if (upsertError) {
    if (upsertError.code === '23505') {
      await adminClient.auth.admin.deleteUser(created.user.id).catch(() => {})
      return {
        success: false,
        error: 'An account with this email or phone number already exists.',
      }
    }
    return { success: false, error: getSafeErrorMessage(upsertError, 'Driver account created, but saving profile details failed. Please update it later.', 'addDriverAccount:upsertProfile') }
  }

  updateTag('user-role')
  revalidatePath('/operator/fleet')
  return { success: true, driverId: created.user.id }
}

/**
 * Removes a driver belonging exclusively to the calling operator via atomic SECURITY DEFINER RPC.
 * Blocks removal while the driver has an active in_transit trip.
 * Clears allotments from the operator's vehicles, templates, and upcoming runs, then demotes
 * the account back to 'customer' while preserving historical completed/cancelled trip logs.
 */
export async function removeDriver(driverId: string) {
  if (!UUID_REGEX.test(driverId || '')) {
    return { success: false, error: 'Invalid driver ID.' }
  }

  const supabase = await createClient()
  const { user, error: authErr } = await requireOperator(supabase)
  if (!user || authErr) {
    return { success: false, error: authErr || 'Unauthorized' }
  }

  const { data: rpcData, error: rpcError } = await supabase.rpc('operator_remove_driver', {
    p_driver_id: driverId,
  })

  if (rpcError) {
    return {
      success: false,
      error: getSafeErrorMessage(
        rpcError,
        'Failed to remove driver. Please try again.',
        'removeDriver:rpc'
      ),
    }
  }

  const result = rpcData as { success?: boolean; error?: string; message?: string } | null
  if (!result?.success) {
    return {
      success: false,
      error: result?.error || 'Failed to remove driver. Please try again.',
    }
  }

  updateTag('user-role')
  updateTag('vehicles')
  updateTag('schedules')
  revalidatePath('/operator/fleet')
  revalidatePath('/operator')
  revalidatePath('/driver')
  return {
    success: true,
    message: result.message || 'Driver removed from your fleet.',
  }
}

/**
 * Updates a vehicle's custom row-by-row seat layout (door side, driver side, integer seat numbers)
 * and keeps vehicles.capacity_seats synced with the placed seat count.
 */
export async function updateVehicleSeatLayout(vehicleId: string, rawLayout: unknown) {
  if (!UUID_REGEX.test(vehicleId || '')) {
    return { success: false, error: 'Invalid vehicle ID.' }
  }

  const supabase = await createClient()
  const { user, error: authErr } = await requireOperator(supabase)
  if (!user || authErr) {
    return { success: false, error: authErr || 'Unauthorized' }
  }

  const { data: vehicle } = await supabase
    .from('vehicles')
    .select('id, owner_id')
    .eq('id', vehicleId)
    .is('deleted_at', null)
    .single()

  if (!vehicle || vehicle.owner_id !== user.id) {
    return { success: false, error: 'You can only edit seat layouts for your own vehicles.' }
  }

  const validated = validateCustomSeatLayout(rawLayout)
  if (!validated.valid || !validated.layout) {
    return { success: false, error: validated.error || 'Invalid seat layout.' }
  }

  const { error: updateError } = await supabase
    .from('vehicles')
    .update({
      seat_layout: validated.layout as unknown as Json,
      capacity_seats: validated.seatCount,
      updated_at: new Date().toISOString(),
    })
    .eq('id', vehicleId)
    .eq('owner_id', user.id)

  if (updateError) {
    return {
      success: false,
      error: getSafeErrorMessage(
        updateError,
        'Failed to save seat layout. Please try again.',
        'updateVehicleSeatLayout'
      ),
    }
  }

  updateTag('vehicles')
  updateTag('schedules')
  revalidatePath('/operator/fleet')
  revalidatePath('/operator')
  revalidatePath('/')
  return { success: true, seatCount: validated.seatCount }
}

/**
 * Uploads a single bus photo into the operator's folder in `vehicle-images`.
 * Keeping one file per Server Action request avoids hitting the 4 MB body size limit
 * when operators upload multiple photos (up to 10 × 2 MB per bus).
 */
export async function uploadVehicleGalleryPhoto(formData: FormData) {
  const supabase = await createClient()
  const { user, error: authErr } = await requireOperator(supabase)
  if (!user || authErr) {
    return { success: false, error: authErr || 'Unauthorized' }
  }

  const vehicleId = ((formData.get('vehicle_id') as string) || '').trim()
  if (vehicleId) {
    if (!UUID_REGEX.test(vehicleId)) {
      return { success: false, error: 'Invalid vehicle ID.' }
    }
    const { data: existing, error: fetchErr } = await supabase
      .from('vehicles')
      .select('id, owner_id')
      .eq('id', vehicleId)
      .is('deleted_at', null)
      .single()

    if (fetchErr || !existing || existing.owner_id !== user.id) {
      return { success: false, error: 'You can only upload photos for your own vehicles.' }
    }
  }

  const photoEntry = formData.get('photo')
  if (!(photoEntry instanceof File) || photoEntry.size === 0) {
    return { success: false, error: 'Please choose a valid image file.' }
  }

  const fileLabel = vehicleId || 'new-bus'
  const uploadRes = await uploadVehiclePhoto(
    supabase,
    user.id,
    photoEntry,
    fileLabel,
    'uploadVehicleGalleryPhoto'
  )

  if (uploadRes.error || !uploadRes.publicUrl) {
    return {
      success: false,
      error: uploadRes.error || 'Could not upload bus photo. Please try again.',
    }
  }

  return { success: true, publicUrl: uploadRes.publicUrl }
}

/**
 * Removes newly uploaded storage photos that were never saved to a vehicle record.
 * Strictly scoped to the authenticated operator's `<user.id>/` storage prefix.
 */
export async function cleanupUploadedVehiclePhotos(urls: string[]) {
  const supabase = await createClient()
  const { user, error: authErr } = await requireOperator(supabase)
  if (!user || authErr) {
    return { success: false, error: authErr || 'Unauthorized' }
  }

  if (!Array.isArray(urls) || urls.length === 0) {
    return { success: true }
  }

  const paths = urls
    .map((url) => extractOwnedStoragePath(String(url || ''), user.id))
    .filter((p): p is string => Boolean(p))

  if (paths.length > 0) {
    await supabase.storage.from('vehicle-images').remove(paths).catch(() => {})
  }

  return { success: true }
}

/**
 * Updates a bus's name, registration number, features, active status, and photo gallery.
 * Validates MIME type, file size (max 2 MB), and image magic bytes before uploading to Storage.
 */
export async function updateVehicleDetails(formData: FormData) {
  const supabase = await createClient()
  const { user, error: authErr } = await requireOperator(supabase)
  if (!user || authErr) {
    return { success: false, error: authErr || 'Unauthorized' }
  }

  const vehicleId = ((formData.get('vehicle_id') as string) || '').trim()
  if (!UUID_REGEX.test(vehicleId)) {
    return { success: false, error: 'Invalid vehicle ID.' }
  }

  const name = sanitizePlainText(formData.get('name'), 100)
  const registration_number = sanitizePlainText(formData.get('registration_number'), 40) || null
  const features = sanitizePlainText(formData.get('features'), 160) || null
  const is_active = formData.get('is_active') === 'true'
  const removePhoto = formData.get('remove_photo') === 'true'
  const parsedImageUrls = parseImageUrlsJson(formData.get('image_urls'))
  const photoEntry = formData.get('photo')

  if (!name || name.length < 2) {
    return { success: false, error: 'Bus name must be at least 2 characters.' }
  }

  const { data: existing, error: fetchErr } = await supabase
    .from('vehicles')
    .select('id, owner_id, image_url, image_urls')
    .eq('id', vehicleId)
    .is('deleted_at', null)
    .single()

  if (fetchErr || !existing || existing.owner_id !== user.id) {
    return { success: false, error: 'You can only edit your own vehicles.' }
  }

  const previousUrls = getVehicleImages(existing)
  let nextImageUrls: string[]

  if (parsedImageUrls !== null) {
    const validatedUrls = validateVehicleImageUrls(parsedImageUrls)
    if (validatedUrls.error) {
      return { success: false, error: validatedUrls.error }
    }
    nextImageUrls = validatedUrls.urls
  } else {
    nextImageUrls = removePhoto ? [] : previousUrls
  }

  if (photoEntry instanceof File && photoEntry.size > 0) {
    if (nextImageUrls.length >= MAX_VEHICLE_IMAGES) {
      return {
        success: false,
        error: `You can upload up to ${MAX_VEHICLE_IMAGES} photos per bus.`,
      }
    }
    const uploadRes = await uploadVehiclePhoto(
      supabase,
      user.id,
      photoEntry,
      vehicleId,
      'updateVehicleDetails:upload'
    )
    if (uploadRes.error || !uploadRes.publicUrl) {
      return {
        success: false,
        error: uploadRes.error || 'Could not upload bus photo. Please try again.',
      }
    }
    nextImageUrls = [
      uploadRes.publicUrl,
      ...nextImageUrls.filter((u) => u !== uploadRes.publicUrl),
    ]
  }

  const nextImageUrl: string | null = nextImageUrls[0] || null

  const { error: updateErr } = await supabase
    .from('vehicles')
    .update({
      name,
      registration_number,
      features,
      image_url: nextImageUrl,
      image_urls: nextImageUrls,
      is_active,
      updated_at: new Date().toISOString(),
    })
    .eq('id', vehicleId)
    .eq('owner_id', user.id)

  if (updateErr) {
    return {
      success: false,
      error: getSafeErrorMessage(
        updateErr,
        'Failed to update bus details. Please try again.',
        'updateVehicleDetails:update'
      ),
    }
  }

  // Clean up removed uploaded storage photos (never deletes static /images/* files)
  const keptSet = new Set(nextImageUrls)
  const pathsToRemove = previousUrls
    .filter((url) => !keptSet.has(url))
    .map((url) => extractOwnedStoragePath(url, user.id))
    .filter((p): p is string => Boolean(p))

  if (pathsToRemove.length > 0) {
    await supabase.storage.from('vehicle-images').remove(pathsToRemove).catch(() => {})
  }

  updateTag('vehicles')
  updateTag('schedules')
  revalidatePath('/operator/fleet')
  revalidatePath('/operator')
  revalidatePath('/')
  return { success: true, image_url: nextImageUrl, image_urls: nextImageUrls }
}

/**
 * Toggles whether online seat booking is enabled for a specific bus in real time.
 */
export async function toggleVehicleSeatBooking(vehicleId: string, enabled: boolean) {
  const supabase = await createClient()
  const { user, error: authErr } = await requireOperator(supabase)
  if (!user || authErr) {
    return { success: false, error: authErr || 'Unauthorized' }
  }

  if (!UUID_REGEX.test(vehicleId)) {
    return { success: false, error: 'Invalid vehicle ID.' }
  }

  const { data: existing, error: fetchErr } = await supabase
    .from('vehicles')
    .select('id, owner_id')
    .eq('id', vehicleId)
    .is('deleted_at', null)
    .single()

  if (fetchErr || !existing || existing.owner_id !== user.id) {
    return { success: false, error: 'You can only update your own vehicles.' }
  }

  const { error: updateErr } = await supabase
    .from('vehicles')
    .update({
      seat_booking_enabled: Boolean(enabled),
      updated_at: new Date().toISOString(),
    })
    .eq('id', vehicleId)
    .eq('owner_id', user.id)

  if (updateErr) {
    return {
      success: false,
      error: getSafeErrorMessage(
        updateErr,
        'Could not update seat booking availability. Please try again.',
        'toggleVehicleSeatBooking'
      ),
    }
  }

  updateTag('vehicles')
  updateTag('schedules')
  revalidatePath('/operator/fleet')
  revalidatePath('/operator')
  revalidatePath('/')
  return { success: true, seat_booking_enabled: Boolean(enabled) }
}

/**
 * Sets the advance seat booking window (in IST calendar days) for either
 * all active buses owned by the calling operator or a specific subset of their buses.
 * Pass `advanceBookingDays: null` for no limit, `0` for same-day only, or `1..365` days ahead.
 */
export async function updateVehiclesAdvanceBookingLimit(params: {
  scope: 'all' | 'selected'
  vehicleIds?: string[]
  advanceBookingDays: number | null
}) {
  const supabase = await createClient()
  const { user, error: authErr } = await requireOperator(supabase)
  if (!user || authErr) {
    return { success: false, error: authErr || 'Unauthorized' }
  }

  const parsedLimit = parseAdvanceBookingDaysInput(params?.advanceBookingDays)
  if (!parsedLimit.valid) {
    return { success: false, error: parsedLimit.error }
  }
  const limitDays = parsedLimit.days

  if (params?.scope !== 'all' && params?.scope !== 'selected') {
    return { success: false, error: 'Invalid scope selected.' }
  }

  const nowIso = new Date().toISOString()

  if (params.scope === 'all') {
    const { data: updatedRows, error: updateErr } = await supabase
      .from('vehicles')
      .update({
        advance_booking_days: limitDays,
        updated_at: nowIso,
      })
      .eq('owner_id', user.id)
      .is('deleted_at', null)
      .select('id')

    if (updateErr) {
      return {
        success: false,
        error: getSafeErrorMessage(
          updateErr,
          'Could not update advance booking limit. Please try again.',
          'updateVehiclesAdvanceBookingLimit:all'
        ),
      }
    }

    const updatedIds = (updatedRows || []).map((r) => r.id)
    if (updatedIds.length === 0) {
      return { success: false, error: 'No buses found in your fleet to update.' }
    }

    updateTag('vehicles')
    updateTag('schedules')
    revalidatePath('/operator/fleet')
    revalidatePath('/operator')
    revalidatePath('/')
    return {
      success: true,
      advance_booking_days: limitDays,
      updated_vehicle_ids: updatedIds,
      updated_count: updatedIds.length,
    }
  }

  // scope === 'selected'
  const rawIds = Array.isArray(params.vehicleIds) ? params.vehicleIds : []
  const uniqueIds = Array.from(new Set(rawIds.map((id) => (typeof id === 'string' ? id.trim() : ''))))

  if (uniqueIds.length === 0) {
    return { success: false, error: 'Please select at least one bus.' }
  }
  if (!uniqueIds.every((id) => UUID_REGEX.test(id))) {
    return { success: false, error: 'One or more selected bus IDs are invalid.' }
  }

  // Strictly verify every selected bus belongs to the calling operator (zero partial updates)
  const { data: ownedRows, error: fetchErr } = await supabase
    .from('vehicles')
    .select('id, owner_id')
    .in('id', uniqueIds)
    .eq('owner_id', user.id)
    .is('deleted_at', null)

  if (fetchErr) {
    return {
      success: false,
      error: getSafeErrorMessage(
        fetchErr,
        'Could not verify selected buses. Please try again.',
        'updateVehiclesAdvanceBookingLimit:verify'
      ),
    }
  }

  if (!ownedRows || ownedRows.length !== uniqueIds.length) {
    return { success: false, error: 'You can only update your own vehicles.' }
  }

  const { data: updatedRows, error: updateErr } = await supabase
    .from('vehicles')
    .update({
      advance_booking_days: limitDays,
      updated_at: nowIso,
    })
    .in('id', uniqueIds)
    .eq('owner_id', user.id)
    .is('deleted_at', null)
    .select('id')

  if (updateErr) {
    return {
      success: false,
      error: getSafeErrorMessage(
        updateErr,
        'Could not update advance booking limit. Please try again.',
        'updateVehiclesAdvanceBookingLimit:selected'
      ),
    }
  }

  const updatedIds = (updatedRows || []).map((r) => r.id)

  updateTag('vehicles')
  updateTag('schedules')
  revalidatePath('/operator/fleet')
  revalidatePath('/operator')
  revalidatePath('/')
  return {
    success: true,
    advance_booking_days: limitDays,
    updated_vehicle_ids: updatedIds,
    updated_count: updatedIds.length,
  }
}
