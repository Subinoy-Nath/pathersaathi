'use server'

import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/utils/supabase/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { normalizeIndianPhoneNumber, parseOptionalIndianPhone } from '@/utils/phone'
import { HeaderNoticeVariant } from '@/lib/platformSettings'
import { revalidatePath, updateTag } from 'next/cache'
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
    return { supabase, user: null, error: 'Unauthorized: Server role required.' }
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

  const mode = (formData.get('mode') as string) || 'create'
  const name = (formData.get('name') as string)?.trim() || ''
  const email = (formData.get('email') as string)?.trim().toLowerCase() || ''
  const identifier = (formData.get('identifier') as string)?.trim() || ''
  const businessName = (formData.get('business_name') as string)?.trim() || ''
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
      return { success: false, error: rpcError.message || 'Failed to promote user.' }
    }

    const parsed = rpcData as { success?: boolean; error?: string } | null
    if (!parsed?.success) {
      return { success: false, error: parsed?.error || 'Failed to promote user to operator.' }
    }

    updateTag('user-role')
    revalidatePath('/server')
    return { success: true, message: 'User promoted to verified operator.' }
  }

  // Mode: 'create'
  if (!name || name.length < 2) {
    return { success: false, error: 'Operator name must be at least 2 characters.' }
  }
  if (!email || !email.includes('@')) {
    return { success: false, error: 'A valid email address is required.' }
  }
  if (!password || password.length < 8) {
    return { success: false, error: 'Initial password must be at least 8 characters.' }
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
        error: createError?.message || 'Failed to create operator auth account.',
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
      return {
        success: false,
        error: 'Auth user created, but updating operator profile failed: ' + upsertError.message,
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
    return { success: false, error: 'Supabase configuration is missing.' }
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
      error:
        signUpError?.message ||
        'Could not create operator account. Configure SUPABASE_SERVICE_ROLE_KEY for direct admin creation.',
    }
  }

  const { data: rpcData, error: rpcError } = await supabase.rpc('server_promote_user_to_operator', {
    p_identifier: email,
    p_name: name,
    p_whatsapp_number: normalizedWhatsapp || undefined,
    p_business_name: businessName || undefined,
  })

  if (rpcError) {
    return { success: false, error: rpcError.message || 'Created user but failed to assign operator role.' }
  }

  const parsed = rpcData as { success?: boolean; error?: string } | null
  if (!parsed?.success) {
    return { success: false, error: parsed?.error || 'Created user but could not promote to operator.' }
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
  const { supabase, user, error } = await requireServerUser()
  if (!user || error) {
    return { success: false, error: error || 'Unauthorized' }
  }

  const { data: rpcData, error: rpcError } = await supabase.rpc('server_update_operator_status', {
    p_user_id: operatorId,
    p_verification_status: status,
  })

  if (rpcError) {
    return { success: false, error: rpcError.message || 'Failed to update operator status.' }
  }

  const parsed = rpcData as { success?: boolean; error?: string } | null
  if (!parsed?.success) {
    return { success: false, error: parsed?.error || 'Failed to update operator status.' }
  }

  revalidatePath('/server')
  return { success: true, message: `Operator status updated to ${status}.` }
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
  const name = (formData.get('name') as string)?.trim()
  const businessName = (formData.get('business_name') as string)?.trim() || ''

  if (!operatorId || !name || name.length < 2) {
    return { success: false, error: 'Operator ID and valid name are required.' }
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
    return { success: false, error: rpcError.message || 'Failed to update operator details.' }
  }

  const parsed = rpcData as { success?: boolean; error?: string } | null
  if (!parsed?.success) {
    return { success: false, error: parsed?.error || 'Failed to update operator details.' }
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
  const { supabase, user, error } = await requireServerUser()
  if (!user || error) {
    return { success: false, error: error || 'Unauthorized' }
  }

  const ticketMsg =
    input.ticket_booking_unavailable_message?.trim() ||
    'Ticket booking is temporarily unavailable. Please check back shortly.'
  const wholeBusMsg =
    input.whole_bus_booking_unavailable_message?.trim() ||
    'Whole bus booking is temporarily unavailable. Please check back shortly.'
  const maintTitle = input.maintenance_title?.trim() || 'Server Under Maintenance'
  const maintMsg =
    input.maintenance_message?.trim() ||
    'We are currently performing scheduled maintenance to improve your experience. Please check back shortly.'
  const noticeMsg = input.header_notice_message?.trim() || ''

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
      error: upsertError.message || 'Failed to update platform controls.',
    }
  }

  updateTag('platform-settings')
  revalidatePath('/', 'layout')
  revalidatePath('/server')
  return { success: true, message: 'Platform controls updated.' }
}
