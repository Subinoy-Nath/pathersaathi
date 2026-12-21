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

  // Prevent cancelling bookings after the travel date has passed (IST)
  const { data: booking } = await supabase
    .from('bookings')
    .select('travel_date')
    .eq('id', bookingId)
    .eq('customer_id', user.id)
    .is('deleted_at', null)
    .maybeSingle()

  if (booking?.travel_date) {
    const todayIstStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date())
    if (booking.travel_date < todayIstStr) {
      return { error: 'Cannot cancel a booking after its travel date has passed.' }
    }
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
