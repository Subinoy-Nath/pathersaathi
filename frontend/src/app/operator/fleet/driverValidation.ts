import { SupabaseClient } from '@supabase/supabase-js'

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Validates driver_id:
 * - If null / empty / 'unassigned', returns { driverId: null }.
 * - Validates UUID format to prevent database syntax errors.
 * - Confirms the user exists with role = 'driver', is not suspended, and is not deleted.
 * - When operatorId is provided, confirms the driver belongs exclusively to that operator.
 */
export async function validateDriverId(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>,
  rawDriverId: string | null | undefined,
  operatorId?: string | null
): Promise<{ driverId: string | null; error?: string }> {
  if (!rawDriverId) {
    return { driverId: null }
  }

  const driverId = rawDriverId.trim()
  const lower = driverId.toLowerCase()
  if (
    driverId === '' ||
    lower === 'unassigned' ||
    lower === 'null' ||
    lower === 'none' ||
    lower === 'undefined'
  ) {
    return { driverId: null }
  }

  if (!UUID_REGEX.test(driverId)) {
    return { driverId: null, error: 'Invalid driver ID format.' }
  }

  const { data: driverUser, error: fetchError } = await supabase
    .from('users')
    .select('id, role, verification_status, operator_id')
    .eq('id', driverId)
    .is('deleted_at', null)
    .single()

  if (fetchError || !driverUser) {
    return { driverId: null, error: 'The selected driver does not exist.' }
  }

  if (driverUser.role !== 'driver') {
    return { driverId: null, error: 'The selected user is not a verified driver.' }
  }

  if (driverUser.verification_status === 'suspended') {
    return { driverId: null, error: 'Cannot assign a suspended driver.' }
  }

  if (operatorId && driverUser.operator_id !== operatorId) {
    return { driverId: null, error: 'You can only assign drivers belonging to your fleet.' }
  }

  return { driverId }
}
