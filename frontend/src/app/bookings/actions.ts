'use server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { getSafeErrorMessage } from '@/lib/errorMessages'
import { isValidUuid } from '@/lib/inputValidation'

export async function cancelBooking(bookingId: string) {
  if (!isValidUuid(bookingId)) {
    return { error: 'Invalid booking reference.' }
  }

  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return { error: 'Unauthorized' }
  }

  // Call the atomic PostgreSQL function
  const { error: rpcError } = await supabase.rpc('cancel_booking_atomic', {
    p_booking_id: bookingId,
    p_customer_id: user.id
  })

  if (rpcError) {
    return {
      error: getSafeErrorMessage(
        rpcError,
        'Failed to cancel booking. Please try again.',
        'cancelBooking'
      ),
    }
  }

  revalidatePath('/bookings')
  return { success: true }
}
