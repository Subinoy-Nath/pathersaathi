'use server'

import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/utils/supabase/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { normalizeIndianPhoneNumber, parseOptionalIndianPhone } from '@/utils/phone'
import { getSafeAuthErrorMessage, getSafeErrorMessage, sanitizeUserFacingMessage } from '@/lib/errorMessages'
import { isValidEmail, isValidUuid, sanitizePlainText } from '@/lib/inputValidation'
import { checkUniqueEmailAndPhone } from '@/lib/uniqueAccountCheck'
import type { HeaderNoticeVariant } from '@/lib/platformSettingsShared'
import { revalidatePath, revalidateTag, updateTag } from 'next/cache'
import { Database } from '@/types/database.types'

type ActionResult = {
  success: boolean
  error?: string
  message?: string
}

async function requireServerUser() {
  const supabase = await createClient()
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()

  if (authError || !user) {
    return { supabase, user: null, error: 'You must be logged in.' }
  }

  const { data: profile, error: profileError } = await supabase
    .from('users')
    .select('id, role')
    .eq('id', user.id)
    .single()

  if (profileError || profile?.role !== 'server') {
    const who = user.email ? `${user.email} (${profile?.role || 'unknown'})` : `role "${profile?.role || 'unknown'}"`
    return {
      supabase,
      user: null,
      error: `Unauthorized: You are currently signed in as ${who}. Auth cookies are shared across tabs — sign in with your server account (or use an incognito window to test both roles).`,
    }
  }

  return { supabase, user, error: null }
}

/**
 * Creates a brand-new operator account (or promotes an existing user if requested).
 * Uses SUPABASE_SERVICE_ROLE_KEY when available so the operator is immediately verified,
 * and falls back to an isolated ephemeral signUp + SECURITY DEFINER RPC promotion if not.
 */
export async function addOperator(formData: FormData): Promise<ActionResult> {
  const { supabase, user, error } = await requireServerUser()
  if (!user || error) {
    return { success: false, error: error || 'Unauthorized' }
  }

  const mode = formData.get('mode') === 'promote' ? 'promote' : 'create'
  const name = sanitizePlainText(formData.get('name'), 100)
  const email = ((formData.get('email') as string) || '').trim().toLowerCase()
  const identifier = sanitizePlainText(formData.get('identifier'), 254)
  const businessName = sanitizePlainText(formData.get('business_name'), 120)
  const password = (formData.get('password') as string) || ''
  const phoneParsed = parseOptionalIndianPhone(formData.get('phone_number') as string)
  if (phoneParsed.error) {
    return { success: false, error: phoneParsed.error }
  }
  const normalizedPhone = phoneParsed.phone

  const whatsappParsed = parseOptionalIndianPhone(
    formData.get('whatsapp_number') as string,
    'WhatsApp'
  )
  if (whatsappParsed.error) {
    return { success: false, error: whatsappParsed.error }
  }
  const normalizedWhatsapp = whatsappParsed.phone ?? normalizedPhone

  if (mode === 'promote') {
    if (!identifier) {
      return { success: false, error: 'Please enter the user email or phone number to promote.' }
    }

    let lookupIdentifier = identifier
    if (!identifier.includes('@')) {
      const phoneRes = normalizeIndianPhoneNumber(identifier)
      if (phoneRes.valid) {
        lookupIdentifier = phoneRes.normalized
      }
    }

    const { data: rpcData, error: rpcError } = await supabase.rpc(
      'server_promote_user_to_operator',
      {
        p_identifier: lookupIdentifier,
        p_name: name || undefined,
        p_whatsapp_number: normalizedWhatsapp || undefined,
        p_business_name: businessName || undefined,
      }
    )

    if (rpcError) {
      return {
        success: false,
        error: getSafeErrorMessage(rpcError, 'Failed to promote user to operator. Please try again.', 'addOperator:promote'),
      }
    }

    const parsed = rpcData as { success?: boolean; error?: string } | null
    if (!parsed?.success) {
      return {
        success: false,
        error: sanitizeUserFacingMessage(parsed?.error, 'Failed to promote user to operator.'),
      }
    }

    updateTag('user-role')
    revalidatePath('/server')
    return { success: true, message: 'User promoted to verified operator.' }
  }

  // Mode: 'create'
  if (!name || name.length < 2) {
    return { success: false, error: 'Operator name must be at least 2 characters.' }
  }
  if (!isValidEmail(email)) {
    return { success: false, error: 'A valid email address is required.' }
  }
  if (!password || password.length < 8 || password.length > 128) {
    return { success: false, error: 'Initial password must be between 8 and 128 characters.' }
  }

  const { emailTaken, phoneTaken } = await checkUniqueEmailAndPhone({
    email,
    phoneNumber: normalizedPhone,
  })
  if (emailTaken) {
    return {
      success: false,
      error: "An account with this email already exists. Use 'Promote Existing User' instead.",
    }
  }
  if (phoneTaken) {
    return {
      success: false,
      error: 'This phone number is already registered with another account.',
    }
  }

  const businessDetails = businessName ? { business_name: businessName } : null
  const adminClient = createAdminClient()

  if (adminClient) {
    const { data: created, error: createError } = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        name,
        phone_number: normalizedPhone || undefined,
      },
    })

    if (createError || !created.user) {
      return {
        success: false,
        error: getSafeAuthErrorMessage(createError, 'Failed to create operator account. Please try again.', 'addOperator:createUser'),
      }
    }

    const { error: upsertError } = await adminClient.from('users').upsert(
      {
        id: created.user.id,
        name,
        email,
        phone_number: normalizedPhone,
        whatsapp_number: normalizedWhatsapp,
        role: 'operator',
        verification_status: 'verified',
        operator_business_details: businessDetails,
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
      return {
        success: false,
        error: getSafeErrorMessage(upsertError, 'Operator account created, but updating profile details failed. Please try again.', 'addOperator:upsertProfile'),
      }
    }

    updateTag('user-role')
    revalidatePath('/server')
    return { success: true, message: `Operator ${name} created and verified.` }
  }

  // Fallback when SUPABASE_SERVICE_ROLE_KEY is not configured:
  // Use a non-persistent ephemeral client so the server admin's session is untouched,
  // then promote the newly triggered public.users row via the SECURITY DEFINER RPC.
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!supabaseUrl || !anonKey) {
    return { success: false, error: 'Server configuration is incomplete. Please contact support.' }
  }

  const ephemeralClient = createSupabaseClient<Database>(supabaseUrl, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  })

  const { data: signUpData, error: signUpError } = await ephemeralClient.auth.signUp({
    email,
    password,
    options: {
      data: {
        name,
        phone_number: normalizedPhone || undefined,
      },
    },
  })

  if (signUpError || !signUpData.user) {
    return {
      success: false,
      error: getSafeAuthErrorMessage(
        signUpError,
        'Could not create operator account right now. Please try again.',
        'addOperator:fallbackSignUp'
      ),
    }
  }

  const { data: rpcData, error: rpcError } = await supabase.rpc('server_promote_user_to_operator', {
    p_identifier: email,
    p_name: name,
    p_whatsapp_number: normalizedWhatsapp || undefined,
    p_business_name: businessName || undefined,
  })

  if (rpcError) {
    return {
      success: false,
      error: getSafeErrorMessage(rpcError, 'Account created, but assigning the operator role failed. Please try again.', 'addOperator:fallbackPromote'),
    }
  }

  const parsed = rpcData as { success?: boolean; error?: string } | null
  if (!parsed?.success) {
    return {
      success: false,
      error: sanitizeUserFacingMessage(parsed?.error, 'Account created, but could not assign the operator role.'),
    }
  }

  updateTag('user-role')
  revalidatePath('/server')
  return {
    success: true,
    message: signUpData.session
      ? `Operator ${name} created and verified.`
      : `Operator ${name} created and promoted. They may need to confirm their email before first login.`,
  }
}

/**
 * Updates an operator's verification status ('verified' | 'suspended' | 'unverified').
 */
export async function updateOperatorStatus(
  operatorId: string,
  status: 'verified' | 'suspended' | 'unverified'
): Promise<ActionResult> {
  if (!isValidUuid(operatorId)) {
    return { success: false, error: 'Invalid operator ID.' }
  }
  const allowedStatuses = ['verified', 'suspended', 'unverified']
  if (!allowedStatuses.includes(status)) {
    return { success: false, error: 'Invalid verification status.' }
  }

  const { supabase, user, error } = await requireServerUser()
  if (!user || error) {
    return { success: false, error: error || 'Unauthorized' }
  }

  const { data: rpcData, error: rpcError } = await supabase.rpc('server_update_operator_status', {
    p_user_id: operatorId,
    p_verification_status: status,
  })

  if (rpcError) {
    return {
      success: false,
      error: getSafeErrorMessage(rpcError, 'Failed to update operator status. Please try again.', 'updateOperatorStatus'),
    }
  }

  const parsed = rpcData as { success?: boolean; error?: string } | null
  if (!parsed?.success) {
    return {
      success: false,
      error: sanitizeUserFacingMessage(parsed?.error, 'Failed to update operator status.'),
    }
  }

  updateTag('vehicles')
  updateTag('schedules')
  updateTag('broadcasts')
  revalidatePath('/server')
  revalidatePath('/operator')
  revalidatePath('/operator/fleet')
  revalidatePath('/')
  return { success: true, message: `Operator status updated to ${status}.` }
}

/**
 * Temporarily bans/suspends an operator: hides their buses/routes, pauses their recurring
 * templates, pauses upcoming departures, and deactivates active broadcasts while saving
 * a snapshot so resuming restores only what the ban paused.
 */
export async function banOperator(
  operatorId: string,
  reason?: string
): Promise<ActionResult> {
  if (!isValidUuid(operatorId)) {
    return { success: false, error: 'Invalid operator ID.' }
  }

  const { supabase, user, error } = await requireServerUser()
  if (!user || error) {
    return { success: false, error: error || 'Unauthorized' }
  }

  const cleanReason = sanitizePlainText(reason, 300)

  const { data: rpcData, error: rpcError } = await supabase.rpc('server_ban_operator', {
    p_operator_id: operatorId,
    p_reason: cleanReason || undefined,
  })

  if (rpcError) {
    return {
      success: false,
      error: getSafeErrorMessage(
        rpcError,
        'Failed to temporarily ban operator. Please try again.',
        'banOperator'
      ),
    }
  }

  const parsed = rpcData as {
    success?: boolean
    error?: string
    operator_name?: string
    paused_vehicles?: number
    paused_schedules?: number
  } | null

  if (!parsed?.success) {
    return {
      success: false,
      error: sanitizeUserFacingMessage(parsed?.error, 'Failed to temporarily ban operator.'),
    }
  }

  updateTag('vehicles')
  updateTag('schedules')
  updateTag('broadcasts')
  revalidatePath('/server')
  revalidatePath('/operator')
  revalidatePath('/operator/fleet')
  revalidatePath('/driver')
  revalidatePath('/')

  return {
    success: true,
    message: `${parsed.operator_name || 'Operator'} temporarily banned (${parsed.paused_vehicles ?? 0} bus(es) hidden, ${parsed.paused_schedules ?? 0} departure(s) paused).`,
  }
}

/**
 * Resumes a temporarily banned operator: restores buses, routes, templates, schedules,
 * and broadcasts that were active prior to the ban.
 */
export async function resumeOperator(operatorId: string): Promise<ActionResult> {
  if (!isValidUuid(operatorId)) {
    return { success: false, error: 'Invalid operator ID.' }
  }

  const { supabase, user, error } = await requireServerUser()
  if (!user || error) {
    return { success: false, error: error || 'Unauthorized' }
  }

  const { data: rpcData, error: rpcError } = await supabase.rpc('server_resume_operator', {
    p_operator_id: operatorId,
  })

  if (rpcError) {
    return {
      success: false,
      error: getSafeErrorMessage(
        rpcError,
        'Failed to resume operator. Please try again.',
        'resumeOperator'
      ),
    }
  }

  const parsed = rpcData as {
    success?: boolean
    error?: string
    operator_name?: string
    restored_vehicles?: number
    restored_schedules?: number
  } | null

  if (!parsed?.success) {
    return {
      success: false,
      error: sanitizeUserFacingMessage(parsed?.error, 'Failed to resume operator.'),
    }
  }

  updateTag('vehicles')
  updateTag('schedules')
  updateTag('broadcasts')
  revalidatePath('/server')
  revalidatePath('/operator')
  revalidatePath('/operator/fleet')
  revalidatePath('/driver')
  revalidatePath('/')

  return {
    success: true,
    message: `${parsed.operator_name || 'Operator'} resumed (${parsed.restored_vehicles ?? 0} bus(es) restored, ${parsed.restored_schedules ?? 0} departure(s) restored).`,
  }
}

/**
 * Permanently deletes an operator and everything related to them:
 * vehicles, schedules, recurring templates, routes, route stops, unused custom locations,
 * broadcasts, seat locks, GPS logs, bookings on their fleet, uploaded vehicle photos,
 * and their auth account. Exclusive drivers have their driver access revoked.
 */
export async function deleteOperator(operatorId: string): Promise<ActionResult> {
  if (!isValidUuid(operatorId)) {
    return { success: false, error: 'Invalid operator ID.' }
  }

  const { supabase, user, error } = await requireServerUser()
  if (!user || error) {
    return { success: false, error: error || 'Unauthorized' }
  }

  const { data: rpcData, error: rpcError } = await supabase.rpc('server_delete_operator', {
    p_operator_id: operatorId,
  })

  if (rpcError) {
    return {
      success: false,
      error: getSafeErrorMessage(
        rpcError,
        'Failed to delete operator. Please try again.',
        'deleteOperator'
      ),
    }
  }

  const parsed = rpcData as {
    success?: boolean
    error?: string
    operator_name?: string
    deleted_vehicles?: number
    deleted_schedules?: number
    deleted_templates?: number
  } | null

  if (!parsed?.success) {
    return {
      success: false,
      error: sanitizeUserFacingMessage(parsed?.error, 'Failed to delete operator.'),
    }
  }

  // Best-effort cleanup of uploaded vehicle photos and auth account via service role
  const adminClient = createAdminClient()
  if (adminClient) {
    try {
      const { data: files } = await adminClient.storage
        .from('vehicle-images')
        .list(operatorId, { limit: 1000 })
      if (files && files.length > 0) {
        const paths = files.map((f) => `${operatorId}/${f.name}`)
        await adminClient.storage.from('vehicle-images').remove(paths).catch(() => {})
      }
    } catch {
      // Non-fatal storage cleanup error
    }

    await adminClient.auth.admin.deleteUser(operatorId).catch((err) => {
      console.error('[deleteOperator:authDelete]', err)
    })
  }

  updateTag('user-role')
  updateTag('vehicles')
  updateTag('schedules')
  updateTag('broadcasts')
  updateTag('locations')
  revalidatePath('/server')
  revalidatePath('/operator')
  revalidatePath('/operator/fleet')
  revalidatePath('/driver')
  revalidatePath('/')

  return {
    success: true,
    message: `Deleted ${parsed.operator_name || 'operator'} and removed ${parsed.deleted_vehicles ?? 0} bus(es), ${parsed.deleted_schedules ?? 0} schedule(s), and ${parsed.deleted_templates ?? 0} template(s).`,
  }
}

/**
 * Updates an operator's display name, phone, WhatsApp, and business name.
 */
export async function updateOperatorDetails(formData: FormData): Promise<ActionResult> {
  const { supabase, user, error } = await requireServerUser()
  if (!user || error) {
    return { success: false, error: error || 'Unauthorized' }
  }

  const operatorId = (formData.get('operator_id') as string)?.trim()
  const name = sanitizePlainText(formData.get('name'), 100)
  const businessName = sanitizePlainText(formData.get('business_name'), 120)

  if (!isValidUuid(operatorId) || !name || name.length < 2) {
    return { success: false, error: 'Valid operator ID and name are required.' }
  }

  const phoneParsed = parseOptionalIndianPhone(formData.get('phone_number') as string)
  if (phoneParsed.error) {
    return { success: false, error: phoneParsed.error }
  }

  const whatsappParsed = parseOptionalIndianPhone(
    formData.get('whatsapp_number') as string,
    'WhatsApp'
  )
  if (whatsappParsed.error) {
    return { success: false, error: whatsappParsed.error }
  }

  const { data: rpcData, error: rpcError } = await supabase.rpc('server_update_operator_details', {
    p_user_id: operatorId,
    p_name: name,
    p_phone_number: phoneParsed.phone || undefined,
    p_whatsapp_number: whatsappParsed.phone || undefined,
    p_business_name: businessName || undefined,
  })

  if (rpcError) {
    return {
      success: false,
      error: getSafeErrorMessage(rpcError, 'Failed to update operator details. Please try again.', 'updateOperatorDetails'),
    }
  }

  const parsed = rpcData as { success?: boolean; error?: string } | null
  if (!parsed?.success) {
    return {
      success: false,
      error: sanitizeUserFacingMessage(parsed?.error, 'Failed to update operator details.'),
    }
  }

  revalidatePath('/server')
  return { success: true, message: 'Operator details saved.' }
}

export interface UpdatePlatformControlsInput {
  ticket_booking_enabled: boolean
  ticket_booking_unavailable_message: string
  whole_bus_booking_enabled: boolean
  whole_bus_booking_unavailable_message: string
  maintenance_mode: boolean
  maintenance_title: string
  maintenance_message: string
  header_notice_enabled: boolean
  header_notice_message: string
  header_notice_variant: HeaderNoticeVariant
}

/**
 * Updates the global singleton platform_settings row.
 */
export async function updatePlatformControls(
  input: UpdatePlatformControlsInput
): Promise<ActionResult> {
  try {
    const { supabase, user, error } = await requireServerUser()
    if (!user || error) {
      return { success: false, error: error || 'Unauthorized' }
    }

    const ticketMsg =
      sanitizePlainText(input.ticket_booking_unavailable_message, 300) ||
      'Ticket booking is temporarily unavailable. Please check back shortly.'
    const wholeBusMsg =
      sanitizePlainText(input.whole_bus_booking_unavailable_message, 300) ||
      'Whole bus booking is temporarily unavailable. Please check back shortly.'
    const maintTitle = sanitizePlainText(input.maintenance_title, 100) || 'Server Under Maintenance'
    const maintMsg =
      sanitizePlainText(input.maintenance_message, 500) ||
      'We are currently performing scheduled maintenance to improve your experience. Please check back shortly.'
    const noticeMsg = sanitizePlainText(input.header_notice_message, 200)

    if (input.header_notice_enabled && noticeMsg.length === 0) {
      return {
        success: false,
        error: 'Please enter a message before enabling the header announcement line.',
      }
    }

    const validVariants: HeaderNoticeVariant[] = ['info', 'warning', 'critical', 'success']
    const variant = validVariants.includes(input.header_notice_variant)
      ? input.header_notice_variant
      : 'info'

    const { error: upsertError } = await supabase.from('platform_settings').upsert(
      {
        id: 1,
        ticket_booking_enabled: Boolean(input.ticket_booking_enabled),
        ticket_booking_unavailable_message: ticketMsg,
        whole_bus_booking_enabled: Boolean(input.whole_bus_booking_enabled),
        whole_bus_booking_unavailable_message: wholeBusMsg,
        maintenance_mode: Boolean(input.maintenance_mode),
        maintenance_title: maintTitle,
        maintenance_message: maintMsg,
        header_notice_enabled: Boolean(input.header_notice_enabled),
        header_notice_message: noticeMsg,
        header_notice_variant: variant,
        updated_by: user.id,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    )

    if (upsertError) {
      return {
        success: false,
        error: getSafeErrorMessage(
          upsertError,
          'Failed to update platform controls. Please try again.',
          'updatePlatformControls'
        ),
      }
    }

    try {
      updateTag('platform-settings')
    } catch (tagErr) {
      console.error('[updatePlatformControls:updateTag]', tagErr)
      try {
        revalidateTag('platform-settings', 'max')
      } catch (revalTagErr) {
        console.error('[updatePlatformControls:revalidateTag]', revalTagErr)
      }
    }

    try {
      revalidatePath('/', 'layout')
      revalidatePath('/server')
    } catch (revalErr) {
      console.error('[updatePlatformControls:revalidatePath]', revalErr)
    }

    return { success: true, message: 'Platform controls updated.' }
  } catch (err) {
    return {
      success: false,
      error: getSafeErrorMessage(
        err,
        'Failed to save platform controls. Please refresh the page and try again.',
        'updatePlatformControls:catch'
      ),
    }
  }
}

export interface SendServerNotificationInput {
  title: string
  message: string
  severity: 'info' | 'warning' | 'critical' | 'success'
  target_role: 'all' | 'customer' | 'operator' | 'driver'
  link_url?: string
  expires_in_hours?: number | null
}

/**
 * Publishes a live notification from the Server Control Console to the navbar bell
 * (and pops up immediately for users who have allowed pop-up notifications).
 */
export async function sendServerNotification(
  input: SendServerNotificationInput
): Promise<ActionResult> {
  const { supabase, user, error } = await requireServerUser()
  if (!user || error) {
    return { success: false, error: error || 'Unauthorized' }
  }

  const title = sanitizePlainText(input.title, 100)
  const message = sanitizePlainText(input.message, 500)
  if (title.length < 2) {
    return { success: false, error: 'Notification title must be at least 2 characters.' }
  }
  if (message.length < 2) {
    return { success: false, error: 'Notification message must be at least 2 characters.' }
  }

  const allowedSeverities = ['info', 'warning', 'critical', 'success']
  const severity = allowedSeverities.includes(input.severity) ? input.severity : 'info'

  const allowedRoles = ['all', 'customer', 'operator', 'driver']
  const target_role = allowedRoles.includes(input.target_role) ? input.target_role : 'all'

  const rawLink = (input.link_url || '').trim()
  let link_url: string | null = null
  if (rawLink) {
    if (!rawLink.startsWith('/') || rawLink.startsWith('//')) {
      return { success: false, error: 'Optional link must be an internal path starting with / (e.g., /bookings).' }
    }
    link_url = rawLink.slice(0, 200)
  }

  // Enforce 7-day maximum notification retention (168 hours)
  const rawHours =
    typeof input.expires_in_hours === 'number' && input.expires_in_hours > 0
      ? input.expires_in_hours
      : 168
  const clampedHours = Math.min(Math.max(rawHours, 1), 168)
  const expires_at = new Date(Date.now() + clampedHours * 3600 * 1000).toISOString()

  const { error: insertError } = await supabase.from('server_notifications').insert({
    title,
    message,
    severity,
    target_role,
    link_url,
    created_by: user.id,
    is_active: true,
    expires_at,
  })

  if (insertError) {
    return {
      success: false,
      error: getSafeErrorMessage(
        insertError,
        'Failed to send notification. Please try again.',
        'sendServerNotification'
      ),
    }
  }

  revalidatePath('/server')
  return { success: true, message: 'Notification sent live!' }
}

/**
 * Deletes a sent server notification so it disappears from all users' navbar bells.
 */
export async function deleteServerNotification(notificationId: string): Promise<ActionResult> {
  if (!isValidUuid(notificationId)) {
    return { success: false, error: 'Invalid notification ID.' }
  }

  const { supabase, user, error } = await requireServerUser()
  if (!user || error) {
    return { success: false, error: error || 'Unauthorized' }
  }

  const { error: deleteError } = await supabase
    .from('server_notifications')
    .delete()
    .eq('id', notificationId)

  if (deleteError) {
    return {
      success: false,
      error: getSafeErrorMessage(
        deleteError,
        'Failed to delete notification. Please try again.',
        'deleteServerNotification'
      ),
    }
  }

  revalidatePath('/server')
  return { success: true, message: 'Notification deleted.' }
}

/**
 * Creates a new FAQ entry shown on the homepage. Server role only.
 */
export async function createFaq(formData: FormData): Promise<ActionResult> {
  const { supabase, user, error } = await requireServerUser()
  if (!user || error) {
    return { success: false, error: error || 'Unauthorized' }
  }

  const question = sanitizePlainText(formData.get('question'), 300)
  const answer = sanitizePlainText(formData.get('answer'), 2000)
  const orderRaw = (formData.get('display_order') as string | null)?.trim()
  const isActive = formData.get('is_active') !== 'false'

  if (!question || question.length < 3) {
    return { success: false, error: 'Question must be at least 3 characters.' }
  }
  if (!answer || answer.length < 3) {
    return { success: false, error: 'Answer must be at least 3 characters.' }
  }

  let displayOrder = 0
  if (orderRaw) {
    const parsed = Number(orderRaw)
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 9999) {
      return { success: false, error: 'Display order must be a whole number between 0 and 9999.' }
    }
    displayOrder = parsed
  } else {
    const { data: lastRow } = await supabase
      .from('faqs')
      .select('display_order')
      .order('display_order', { ascending: false })
      .limit(1)
      .maybeSingle()
    displayOrder = (lastRow?.display_order ?? 0) + 1
  }

  const { error: insertError } = await supabase.from('faqs').insert({
    question,
    answer,
    display_order: displayOrder,
    is_active: isActive,
    created_by: user.id,
  })

  if (insertError) {
    return {
      success: false,
      error: getSafeErrorMessage(insertError, 'Failed to add FAQ. Please try again.', 'createFaq'),
    }
  }

  updateTag('faqs')
  revalidatePath('/')
  revalidatePath('/server')
  return { success: true, message: 'FAQ added successfully.' }
}

/**
 * Updates an existing FAQ (including seeded old FAQs). Server role only.
 */
export async function updateFaq(formData: FormData): Promise<ActionResult> {
  const { supabase, user, error } = await requireServerUser()
  if (!user || error) {
    return { success: false, error: error || 'Unauthorized' }
  }

  const faqId = ((formData.get('id') as string) || '').trim()
  const question = sanitizePlainText(formData.get('question'), 300)
  const answer = sanitizePlainText(formData.get('answer'), 2000)
  const orderRaw = (formData.get('display_order') as string | null)?.trim()
  const isActive = formData.get('is_active') !== 'false'

  if (!isValidUuid(faqId)) {
    return { success: false, error: 'Invalid FAQ ID.' }
  }
  if (!question || question.length < 3) {
    return { success: false, error: 'Question must be at least 3 characters.' }
  }
  if (!answer || answer.length < 3) {
    return { success: false, error: 'Answer must be at least 3 characters.' }
  }

  const parsedOrder = orderRaw !== undefined && orderRaw !== '' ? Number(orderRaw) : 0
  if (!Number.isInteger(parsedOrder) || parsedOrder < 0 || parsedOrder > 9999) {
    return { success: false, error: 'Display order must be a whole number between 0 and 9999.' }
  }

  const { error: updateError } = await supabase
    .from('faqs')
    .update({
      question,
      answer,
      display_order: parsedOrder,
      is_active: isActive,
    })
    .eq('id', faqId)

  if (updateError) {
    return {
      success: false,
      error: getSafeErrorMessage(updateError, 'Failed to update FAQ. Please try again.', 'updateFaq'),
    }
  }

  updateTag('faqs')
  revalidatePath('/')
  revalidatePath('/server')
  return { success: true, message: 'FAQ updated successfully.' }
}

/**
 * Shows or hides an FAQ on the homepage without deleting it. Server role only.
 */
export async function toggleFaqStatus(faqId: string, isActive: boolean): Promise<ActionResult> {
  if (!isValidUuid(faqId)) {
    return { success: false, error: 'Invalid FAQ ID.' }
  }

  const { supabase, user, error } = await requireServerUser()
  if (!user || error) {
    return { success: false, error: error || 'Unauthorized' }
  }

  const { error: updateError } = await supabase
    .from('faqs')
    .update({ is_active: Boolean(isActive) })
    .eq('id', faqId)

  if (updateError) {
    return {
      success: false,
      error: getSafeErrorMessage(updateError, 'Failed to update FAQ visibility.', 'toggleFaqStatus'),
    }
  }

  updateTag('faqs')
  revalidatePath('/')
  revalidatePath('/server')
  return {
    success: true,
    message: isActive ? 'FAQ is now visible on homepage.' : 'FAQ hidden from homepage.',
  }
}

/**
 * Deletes an FAQ permanently. Server role only.
 */
export async function deleteFaq(faqId: string): Promise<ActionResult> {
  if (!isValidUuid(faqId)) {
    return { success: false, error: 'Invalid FAQ ID.' }
  }

  const { supabase, user, error } = await requireServerUser()
  if (!user || error) {
    return { success: false, error: error || 'Unauthorized' }
  }

  const { error: deleteError } = await supabase.from('faqs').delete().eq('id', faqId)

  if (deleteError) {
    return {
      success: false,
      error: getSafeErrorMessage(deleteError, 'Failed to delete FAQ. Please try again.', 'deleteFaq'),
    }
  }

  updateTag('faqs')
  revalidatePath('/')
  revalidatePath('/server')
  return { success: true, message: 'FAQ deleted.' }
}
