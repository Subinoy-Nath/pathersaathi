'use server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { getSafeErrorMessage } from '@/lib/errorMessages'
import { isValidUuid, sanitizePlainText } from '@/lib/inputValidation'

export async function updateBookingStatus(
  bookingId: string,
  status: 'approved' | 'rejected' | 'cancelled',
  reason?: string
) {
  if (!isValidUuid(bookingId)) {
    return { error: 'Invalid booking ID.' }
  }

  const allowedStatuses = ['approved', 'rejected', 'cancelled']
  if (!allowedStatuses.includes(status)) {
    return { error: 'Invalid booking status.' }
  }

  const safeReason = reason ? sanitizePlainText(reason, 500) : undefined

  const supabase = await createClient()

  // 1. Authenticate user
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return { error: 'Unauthorized' }
  }

  if (status === 'cancelled') {
    if (!safeReason || safeReason.length < 3) {
      return { error: 'A reason is required when cancelling an approved booking (minimum 3 characters).' }
    }
  }

  // 2. Call the atomic PostgreSQL function
  const { error: rpcError } = await supabase.rpc('update_booking_status_atomic', {
    p_booking_id: bookingId,
    p_actor_id: user.id,
    p_new_status: status,
    p_reason: safeReason || undefined
  })

  if (rpcError) {
    return {
      error: getSafeErrorMessage(
        rpcError,
        'Failed to update booking status. Please try again.',
        'updateBookingStatus'
      ),
    }
  }

  // Use 'page' to strictly revalidate only the /operator route segment, preventing full-layout reloads
  revalidatePath('/operator', 'page')
  return { success: true }
}

import { cookies } from 'next/headers'

export async function clearFrontendHistory() {
  const cookieStore = await cookies()
  cookieStore.set('operator_cleared_time', Date.now().toString(), { path: '/' })
  revalidatePath('/operator', 'page')
  return { success: true }
}
