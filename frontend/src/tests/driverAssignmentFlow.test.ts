import assert from 'node:assert'
import test from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { Database } from '../types/database.types'
import { validateDriverId, UUID_REGEX } from '../app/operator/fleet/driverValidation'
import { assignDriverToSchedule, assignDriverToTemplate, createRecurringScheduleTemplate, upsertSchedule } from '../app/operator/fleet/actions'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'http://127.0.0.1:54321'
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU'

// Service client with full privileges for fixture setup & verification
const adminClient = createClient<Database>(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
})

test('Driver Assignment Flow & Security Integrity', async (t) => {
  const runId = Date.now()

  // 1. Setup Test Users: Operator 1, Operator 2, Driver 1, Driver 2, Customer, Suspended Driver
  const operatorEmail = `test_op_${runId}@example.com`
  const otherOpEmail = `test_otherop_${runId}@example.com`
  const driver1Email = `test_drv1_${runId}@example.com`
  const driver2Email = `test_drv2_${runId}@example.com`
  const customerEmail = `test_cust_${runId}@example.com`
  const suspendedDriverEmail = `test_susp_${runId}@example.com`
  const password = 'Password123!'

  // Create Operator 1
  const { data: opAuth } = await adminClient.auth.admin.createUser({
    email: operatorEmail,
    password,
    email_confirm: true,
    user_metadata: { name: 'Fleet Operator' }
  })
  assert.ok(opAuth.user?.id, 'Operator created')
  const operatorId = opAuth.user.id

  await adminClient.from('users').update({
    role: 'operator',
    verification_status: 'verified'
  }).eq('id', operatorId)

  // Create Operator 2 (unauthorized other operator)
  const { data: otherOpAuth } = await adminClient.auth.admin.createUser({
    email: otherOpEmail,
    password,
    email_confirm: true,
    user_metadata: { name: 'Other Operator' }
  })
  assert.ok(otherOpAuth.user?.id, 'Other Operator created')
  const otherOpId = otherOpAuth.user.id

  await adminClient.from('users').update({
    role: 'operator',
    verification_status: 'verified'
  }).eq('id', otherOpId)

  // Create Driver 1
  const { data: drv1Auth } = await adminClient.auth.admin.createUser({
    email: driver1Email,
    password,
    email_confirm: true,
    user_metadata: { name: 'Verified Driver One' }
  })
  assert.ok(drv1Auth.user?.id, 'Driver 1 created')
  const driver1Id = drv1Auth.user.id

  await adminClient.from('users').update({
    role: 'driver',
    operator_id: operatorId,
    verification_status: 'verified',
    phone_number: `+9198765${String(runId).slice(-5)}`
  }).eq('id', driver1Id)

  // Create Driver 2
  const { data: drv2Auth } = await adminClient.auth.admin.createUser({
    email: driver2Email,
    password,
    email_confirm: true,
    user_metadata: { name: 'Verified Driver Two' }
  })
  assert.ok(drv2Auth.user?.id, 'Driver 2 created')
  const driver2Id = drv2Auth.user.id

  await adminClient.from('users').update({
    role: 'driver',
    operator_id: operatorId,
    verification_status: 'verified',
    phone_number: `+9198766${String(runId).slice(-5)}`
  }).eq('id', driver2Id)

  // Create Customer
  const { data: custAuth } = await adminClient.auth.admin.createUser({
    email: customerEmail,
    password,
    email_confirm: true,
    user_metadata: { name: 'Test Customer' }
  })
  assert.ok(custAuth.user?.id, 'Customer created')
  const customerId = custAuth.user.id

  await adminClient.from('users').update({
    role: 'customer',
    verification_status: 'verified'
  }).eq('id', customerId)

  // Create Suspended Driver
  const { data: suspAuth } = await adminClient.auth.admin.createUser({
    email: suspendedDriverEmail,
    password,
    email_confirm: true,
    user_metadata: { name: 'Suspended Driver' }
  })
  assert.ok(suspAuth.user?.id, 'Suspended Driver created')
  const suspendedDriverId = suspAuth.user.id

  await adminClient.from('users').update({
    role: 'driver',
    operator_id: operatorId,
    verification_status: 'suspended'
  }).eq('id', suspendedDriverId)

  // Authenticate scoped clients
  const operatorClient = createClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  })
  const { error: opSignInErr } = await operatorClient.auth.signInWithPassword({
    email: operatorEmail,
    password
  })
  assert.equal(opSignInErr, null, 'Operator must sign in successfully')

  const otherOpClient = createClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  })
  const { error: otherOpSignInErr } = await otherOpClient.auth.signInWithPassword({
    email: otherOpEmail,
    password
  })
  assert.equal(otherOpSignInErr, null, 'Other Operator must sign in successfully')

  const driver1Client = createClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  })
  const { error: drv1SignInErr } = await driver1Client.auth.signInWithPassword({
    email: driver1Email,
    password
  })
  assert.equal(drv1SignInErr, null, 'Driver 1 must sign in successfully')

  const driver2Client = createClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  })
  const { error: drv2SignInErr } = await driver2Client.auth.signInWithPassword({
    email: driver2Email,
    password
  })
  assert.equal(drv2SignInErr, null, 'Driver 2 must sign in successfully')

  const customerClient = createClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  })
  const { error: custSignInErr } = await customerClient.auth.signInWithPassword({
    email: customerEmail,
    password
  })
  assert.equal(custSignInErr, null, 'Customer must sign in successfully')

  // Setup Location, Vehicle, and Route
  const { data: locOrigin, error: locOriginErr } = await adminClient.from('locations').insert({
    name: `Origin Station ${runId}`,
    description: 'Origin station for test'
  }).select().single()
  assert.ifError(locOriginErr)
  assert.ok(locOrigin?.id)

  const { data: locDest, error: locDestErr } = await adminClient.from('locations').insert({
    name: `Destination Station ${runId}`,
    description: 'Destination station for test'
  }).select().single()
  assert.ifError(locDestErr)
  assert.ok(locDest?.id)

  const { data: vehicle } = await adminClient.from('vehicles').insert({
    owner_id: operatorId,
    name: `Fleet Test Bus ${runId}`,
    vehicle_type: 'bus',
    capacity_seats: 40,
    registration_number: `AS-01-${String(runId).slice(-4)}`,
    is_active: true
  }).select().single()
  assert.ok(vehicle?.id)

  const { data: route } = await adminClient.from('routes').insert({
    owner_id: operatorId,
    origin_id: locOrigin.id,
    destination_id: locDest.id,
    distance_km: 25,
    estimated_duration_mins: 60,
    is_active: true
  }).select().single()
  assert.ok(route?.id)

  const { data: otherRoute, error: otherRouteErr } = await adminClient.from('routes').insert({
    owner_id: otherOpId,
    origin_id: locDest.id,
    destination_id: locOrigin.id,
    distance_km: 30,
    estimated_duration_mins: 70,
    is_active: true
  }).select().single()
  assert.ifError(otherRouteErr)
  assert.ok(otherRoute?.id)

  // --- SUBTEST 1: Input Validation Logic (validateDriverId) ---
  await t.test('1. validateDriverId input validation and role enforcement', async () => {
    // Valid driver
    assert.ok(UUID_REGEX.test(driver1Id), 'driver1Id must match UUID_REGEX')
    const validRes = await validateDriverId(adminClient, driver1Id)
    assert.strictEqual(validRes.driverId, driver1Id)
    assert.strictEqual(validRes.error, undefined)

    // Unassigned variants
    assert.deepStrictEqual(await validateDriverId(adminClient, null), { driverId: null })
    assert.deepStrictEqual(await validateDriverId(adminClient, undefined), { driverId: null })
    assert.deepStrictEqual(await validateDriverId(adminClient, ''), { driverId: null })
    assert.deepStrictEqual(await validateDriverId(adminClient, '   '), { driverId: null })
    assert.deepStrictEqual(await validateDriverId(adminClient, 'unassigned'), { driverId: null })
    assert.deepStrictEqual(await validateDriverId(adminClient, 'null'), { driverId: null })
    assert.deepStrictEqual(await validateDriverId(adminClient, 'none'), { driverId: null })
    assert.deepStrictEqual(await validateDriverId(adminClient, 'undefined'), { driverId: null })

    // Malformed UUID
    const malformed = await validateDriverId(adminClient, 'not-a-valid-uuid')
    assert.strictEqual(malformed.driverId, null)
    assert.strictEqual(malformed.error, 'Invalid driver ID format.')

    // Non-existent driver UUID
    const nonExistentId = '00000000-0000-0000-0000-000000000000'
    const nonExistent = await validateDriverId(adminClient, nonExistentId)
    assert.strictEqual(nonExistent.driverId, null)
    assert.strictEqual(nonExistent.error, 'The selected driver does not exist.')

    // User with role = customer (privilege escalation prevention)
    const customerRes = await validateDriverId(adminClient, customerId)
    assert.strictEqual(customerRes.driverId, null)
    assert.strictEqual(customerRes.error, 'The selected user is not a verified driver.')

    // Suspended driver
    const suspendedRes = await validateDriverId(adminClient, suspendedDriverId)
    assert.strictEqual(suspendedRes.driverId, null)
    assert.strictEqual(suspendedRes.error, 'Cannot assign a suspended driver.')
  })

  // --- SUBTEST 2: Operator Driver Query Verification ---
  await t.test('2. Operator query fetches all users with role = "driver"', async () => {
    const { data: drivers, error } = await adminClient
      .from('users')
      .select('id, name, phone_number, email, verification_status')
      .eq('role', 'driver')
      .is('deleted_at', null)
      .order('name', { ascending: true })

    assert.ifError(error)
    assert.ok(Array.isArray(drivers), 'Drivers must be an array')
    assert.ok(drivers.length >= 2, 'Must include at least the two created drivers')

    const found1 = drivers.find(d => d.id === driver1Id)
    const found2 = drivers.find(d => d.id === driver2Id)
    const foundCust = drivers.find(d => d.id === customerId)

    assert.ok(found1, 'Driver 1 must be present in drivers list')
    assert.strictEqual(found1.name, 'Verified Driver One')
    assert.ok(found2, 'Driver 2 must be present in drivers list')
    assert.strictEqual(foundCust, undefined, 'Customer must NOT be present in drivers list')
  })

  // --- SUBTEST 3: Recurring Schedule Template Driver Persistence & Authorization ---
  let templateId: string
  await t.test('3. Template creation and authorization checks via server actions', async () => {
    // 3a. Customer attempts to create template -> rejected
    const custFd = new FormData()
    custFd.set('vehicle_id', vehicle.id)
    custFd.set('route_id', route.id)
    custFd.set('departure_time', '8:15')
    custFd.set('estimated_duration_mins', '60')
    custFd.set('base_fare', '150')
    custFd.set('total_seats', '35')
    custFd.set('days_of_week', JSON.stringify([0, 1, 2, 3, 4, 5, 6]))
    custFd.set('default_driver_id', driver1Id)

    const custCreateRes = await createRecurringScheduleTemplate(custFd, customerClient)
    assert.strictEqual(custCreateRes.success, false)
    assert.strictEqual(custCreateRes.error, 'Only operators can manage recurring schedule templates.')

    // 3b. Operator attempts to create template with suspended driver -> rejected
    const suspFd = new FormData()
    suspFd.set('vehicle_id', vehicle.id)
    suspFd.set('route_id', route.id)
    suspFd.set('departure_time', '8:15')
    suspFd.set('estimated_duration_mins', '60')
    suspFd.set('base_fare', '150')
    suspFd.set('total_seats', '35')
    suspFd.set('days_of_week', JSON.stringify([0, 1, 2, 3, 4, 5, 6]))
    suspFd.set('default_driver_id', suspendedDriverId)

    const suspCreateRes = await createRecurringScheduleTemplate(suspFd, operatorClient)
    assert.strictEqual(suspCreateRes.success, false)
    assert.strictEqual(suspCreateRes.error, 'Cannot assign a suspended driver.')

    // 3c. Operator attempts to create template with customer user as driver -> rejected
    const custDrvFd = new FormData()
    custDrvFd.set('vehicle_id', vehicle.id)
    custDrvFd.set('route_id', route.id)
    custDrvFd.set('departure_time', '8:15')
    custDrvFd.set('estimated_duration_mins', '60')
    custDrvFd.set('base_fare', '150')
    custDrvFd.set('total_seats', '35')
    custDrvFd.set('days_of_week', JSON.stringify([0, 1, 2, 3, 4, 5, 6]))
    custDrvFd.set('default_driver_id', customerId)

    const custDrvCreateRes = await createRecurringScheduleTemplate(custDrvFd, operatorClient)
    assert.strictEqual(custDrvCreateRes.success, false)
    assert.strictEqual(custDrvCreateRes.error, 'The selected user is not a verified driver.')

    // 3d. Operator creates template via createRecurringScheduleTemplate with JSON days_of_week, single digit hour departure_time '8:15', and driver1Id
    const opFd = new FormData()
    opFd.set('vehicle_id', vehicle.id)
    opFd.set('route_id', route.id)
    opFd.set('departure_time', '8:15')
    opFd.set('estimated_duration_mins', '60')
    opFd.set('base_fare', '150')
    opFd.set('total_seats', '35')
    opFd.set('days_of_week', JSON.stringify([0, 1, 2, 3, 4, 5, 6]))
    opFd.set('default_driver_id', driver1Id)

    const opCreateRes = await createRecurringScheduleTemplate(opFd, operatorClient)
    assert.strictEqual(opCreateRes.success, true, 'createRecurringScheduleTemplate must succeed')
    assert.ok(opCreateRes.template?.id)
    templateId = opCreateRes.template.id

    // Verify in DB that departure_time was normalized to '08:15:00' and default_driver_id was saved
    const { data: createdTmpl } = await adminClient
      .from('recurring_schedule_templates')
      .select(`
        id,
        default_driver_id,
        departure_time,
        default_driver:users!recurring_schedule_templates_default_driver_id_fkey ( id, name, phone_number, role )
      `)
      .eq('id', templateId)
      .single()

    assert.strictEqual(createdTmpl?.default_driver_id, driver1Id)
    assert.strictEqual(createdTmpl?.departure_time, '08:15:00')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const defaultDriver = createdTmpl?.default_driver as any
    assert.strictEqual(defaultDriver?.name, 'Verified Driver One')

    // 3d-2. Operator attempts to create template with out-of-range hour ('25:00') -> rejected
    const invalidTimeFd = new FormData()
    invalidTimeFd.set('vehicle_id', vehicle.id)
    invalidTimeFd.set('route_id', route.id)
    invalidTimeFd.set('departure_time', '25:00')
    invalidTimeFd.set('estimated_duration_mins', '60')
    invalidTimeFd.set('base_fare', '150')
    invalidTimeFd.set('total_seats', '35')
    invalidTimeFd.set('days_of_week', JSON.stringify([1, 2, 3]))

    const invalidTimeRes = await createRecurringScheduleTemplate(invalidTimeFd, operatorClient)
    assert.strictEqual(invalidTimeRes.success, false)
    assert.strictEqual(invalidTimeRes.error, 'Departure time must be a valid time between 00:00 and 23:59.')

    // 3d-3. Operator attempts to use another operator's private route -> rejected
    const unauthRouteFd = new FormData()
    unauthRouteFd.set('vehicle_id', vehicle.id)
    unauthRouteFd.set('route_id', otherRoute.id)
    unauthRouteFd.set('departure_time', '09:00')
    unauthRouteFd.set('estimated_duration_mins', '60')
    unauthRouteFd.set('base_fare', '150')
    unauthRouteFd.set('total_seats', '35')
    unauthRouteFd.set('days_of_week', JSON.stringify([1, 2, 3]))

    const unauthRouteRes = await createRecurringScheduleTemplate(unauthRouteFd, operatorClient)
    assert.strictEqual(unauthRouteRes.success, false)
    assert.strictEqual(unauthRouteRes.error, 'You do not have permission to use this route.')

    // 3d-4. Operator creates template with 'unassigned' driver token -> succeeds with default_driver_id = null
    const unassignedTmplFd = new FormData()
    unassignedTmplFd.set('vehicle_id', vehicle.id)
    unassignedTmplFd.set('route_id', route.id)
    unassignedTmplFd.set('departure_time', '11:00')
    unassignedTmplFd.set('estimated_duration_mins', '60')
    unassignedTmplFd.set('base_fare', '150')
    unassignedTmplFd.set('total_seats', '35')
    unassignedTmplFd.set('days_of_week', JSON.stringify([1, 2]))
    unassignedTmplFd.set('default_driver_id', 'unassigned')

    const unassignedTmplRes = await createRecurringScheduleTemplate(unassignedTmplFd, operatorClient)
    assert.strictEqual(unassignedTmplRes.success, true)
    assert.strictEqual(unassignedTmplRes.template?.default_driver_id, null)

    // 3e. Customer attempts to assign driver to a template -> rejected
    const custTmplRes = await assignDriverToTemplate(templateId, driver1Id, customerClient)
    assert.strictEqual(custTmplRes.success, false)
    assert.strictEqual(custTmplRes.error, 'Only operators can assign drivers to templates.')

    // 3f. Unauthorized other operator attempts to assign driver to Operator 1's template -> rejected
    const otherOpRes = await assignDriverToTemplate(templateId, driver1Id, otherOpClient)
    assert.strictEqual(otherOpRes.success, false)
    assert.strictEqual(otherOpRes.error, 'Template not found.')

    // 3g. Operator attempts to assign suspended driver via assignDriverToTemplate -> rejected
    const suspRes = await assignDriverToTemplate(templateId, suspendedDriverId, operatorClient)
    assert.strictEqual(suspRes.success, false)
    assert.strictEqual(suspRes.error, 'Cannot assign a suspended driver.')

    // 3h. Authorized Operator reassigns Driver 1 to template via assignDriverToTemplate
    const assignRes = await assignDriverToTemplate(templateId, driver1Id, operatorClient)
    assert.strictEqual(assignRes.success, true)
  })

  // --- SUBTEST 4: Direct Schedule Run Driver Persistence & Server Action Checks ---
  let standaloneScheduleId: string
  await t.test('4. Schedule driver assignment and authorization checks via server actions', async () => {
    const departureTime = new Date(Date.now() + 3600000).toISOString()
    const arrivalTime = new Date(Date.now() + 7200000).toISOString()

    // 4a. Customer attempts upsertSchedule -> rejected
    const custSchedFd = new FormData()
    custSchedFd.set('vehicle_id', vehicle.id)
    custSchedFd.set('route_id', route.id)
    custSchedFd.set('departure_time', departureTime)
    custSchedFd.set('arrival_time', arrivalTime)
    custSchedFd.set('total_seats', '35')
    custSchedFd.set('base_fare', '150')
    custSchedFd.set('driver_id', driver1Id)

    const custSchedCreate = await upsertSchedule(custSchedFd, customerClient)
    assert.strictEqual(custSchedCreate.success, false)
    assert.strictEqual(custSchedCreate.error, 'Only operators can manage schedules.')

    // 4b. Operator attempts upsertSchedule with suspended driver -> rejected
    const suspSchedFd = new FormData()
    suspSchedFd.set('vehicle_id', vehicle.id)
    suspSchedFd.set('route_id', route.id)
    suspSchedFd.set('departure_time', departureTime)
    suspSchedFd.set('arrival_time', arrivalTime)
    suspSchedFd.set('total_seats', '35')
    suspSchedFd.set('base_fare', '150')
    suspSchedFd.set('driver_id', suspendedDriverId)

    const suspSchedCreate = await upsertSchedule(suspSchedFd, operatorClient)
    assert.strictEqual(suspSchedCreate.success, false)
    assert.strictEqual(suspSchedCreate.error, 'Cannot assign a suspended driver.')

    // 4b-2. Operator attempts to create schedule with other operator's private route -> rejected
    const unauthSchedRouteFd = new FormData()
    unauthSchedRouteFd.set('vehicle_id', vehicle.id)
    unauthSchedRouteFd.set('route_id', otherRoute.id)
    unauthSchedRouteFd.set('departure_time', departureTime)
    unauthSchedRouteFd.set('arrival_time', arrivalTime)
    unauthSchedRouteFd.set('total_seats', '35')
    unauthSchedRouteFd.set('base_fare', '150')
    unauthSchedRouteFd.set('driver_id', driver1Id)

    const unauthSchedRouteRes = await upsertSchedule(unauthSchedRouteFd, operatorClient)
    assert.strictEqual(unauthSchedRouteRes.success, false)
    assert.strictEqual(unauthSchedRouteRes.error, 'You do not have permission to use this route.')

    // 4c. Operator creates standalone schedule via upsertSchedule with driver1Id -> succeeds
    const opSchedFd = new FormData()
    opSchedFd.set('vehicle_id', vehicle.id)
    opSchedFd.set('route_id', route.id)
    opSchedFd.set('departure_time', departureTime)
    opSchedFd.set('arrival_time', arrivalTime)
    opSchedFd.set('total_seats', '35')
    opSchedFd.set('base_fare', '150')
    opSchedFd.set('driver_id', driver1Id)

    const opSchedCreate = await upsertSchedule(opSchedFd, operatorClient)
    assert.strictEqual(opSchedCreate.success, true, 'upsertSchedule standalone create must succeed')
    assert.ok(opSchedCreate.schedule?.id)
    standaloneScheduleId = opSchedCreate.schedule.id

    // Verify driver_id in database
    const { data: savedSched } = await adminClient
      .from('schedules')
      .select(`
        id,
        driver_id,
        driver:users!schedules_driver_id_fkey ( id, name, phone_number, role )
      `)
      .eq('id', standaloneScheduleId)
      .single()

    assert.strictEqual(savedSched?.driver_id, driver1Id)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const driverObj = savedSched?.driver as any
    assert.strictEqual(driverObj?.name, 'Verified Driver One')

    // 4d. Update existing schedule via upsertSchedule with schedule_id and driver2Id
    const updateSchedFd = new FormData()
    updateSchedFd.set('schedule_id', standaloneScheduleId)
    updateSchedFd.set('driver_id', driver2Id)

    const updateSchedRes = await upsertSchedule(updateSchedFd, operatorClient)
    assert.strictEqual(updateSchedRes.success, true)

    const { data: updatedSched } = await adminClient
      .from('schedules')
      .select('driver_id')
      .eq('id', standaloneScheduleId)
      .single()
    assert.strictEqual(updatedSched?.driver_id, driver2Id)

    // 4d-2. Update existing schedule via upsertSchedule using 'unassigned' token
    const clearDriverFd = new FormData()
    clearDriverFd.set('schedule_id', standaloneScheduleId)
    clearDriverFd.set('driver_id', 'unassigned')

    const clearDriverRes = await upsertSchedule(clearDriverFd, operatorClient)
    assert.strictEqual(clearDriverRes.success, true)

    const { data: clearedSched } = await adminClient
      .from('schedules')
      .select('driver_id')
      .eq('id', standaloneScheduleId)
      .single()
    assert.strictEqual(clearedSched?.driver_id, null)

    // Reassign back to driver1Id via assignDriverToSchedule
    const reassignRes = await assignDriverToSchedule(standaloneScheduleId, driver1Id, operatorClient)
    assert.strictEqual(reassignRes.success, true)

    // 4e. Customer attempts to assign driver to schedule -> rejected
    const custSchedRes = await assignDriverToSchedule(standaloneScheduleId, driver1Id, customerClient)
    assert.strictEqual(custSchedRes.success, false)
    assert.strictEqual(custSchedRes.error, 'Only operators can assign drivers to schedules.')

    // 4f. Unauthorized other operator attempts to assign driver to schedule for vehicle they don't own -> rejected
    const otherOpSchedRes = await assignDriverToSchedule(standaloneScheduleId, driver1Id, otherOpClient)
    assert.strictEqual(otherOpSchedRes.success, false)
    assert.strictEqual(otherOpSchedRes.error, 'You can only assign drivers to schedules for your own vehicles.')
  })

  // --- SUBTEST 5: Rolling Schedules Driver Propagation & Template Reassignment Synchronization ---
  await t.test('5. Rolling schedules propagation and server action template driver synchronization', async () => {
    // 5a. Run generate_rolling_schedules
    const { data: rpcRes, error: rpcError } = await adminClient.rpc('generate_rolling_schedules', {
      p_days_ahead: 14
    })
    assert.ifError(rpcError)
    assert.ok(rpcRes)

    // Query materialized concrete schedules for this template
    const { data: generatedRuns, error: queryError } = await adminClient
      .from('schedules')
      .select('id, template_id, driver_id, status, departure_time')
      .eq('template_id', templateId)

    assert.ifError(queryError)
    assert.ok(Array.isArray(generatedRuns) && generatedRuns.length > 0, 'Runs must be materialized from template')

    // All initial runs must have inherited driver1Id
    for (const run of generatedRuns) {
      assert.strictEqual(run.driver_id, driver1Id, `Materialized run ${run.id} must inherit Driver 1`)
    }

    // Insert a delayed scheduled run (scheduled departure was 30 minutes ago, but still 'scheduled')
    const delayedDeparture = new Date(Date.now() - 30 * 60 * 1000).toISOString()
    const { data: delayedRun, error: delayedErr } = await adminClient
      .from('schedules')
      .insert({
        template_id: templateId,
        vehicle_id: vehicle.id,
        route_id: route.id,
        driver_id: driver1Id,
        departure_time: delayedDeparture,
        arrival_time: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
        total_seats: 35,
        available_seats: 35,
        base_fare: 150.00,
        status: 'scheduled'
      })
      .select()
      .single()
    assert.ifError(delayedErr)
    assert.ok(delayedRun?.id)

    // 5b. TEST CRITICAL BUG FIX: Reassign template to Driver 2 via assignDriverToTemplate.
    // Verify that ALL already-generated future schedules AND today's delayed scheduled departure are updated to Driver 2!
    const reassignRes = await assignDriverToTemplate(templateId, driver2Id, operatorClient)
    assert.strictEqual(reassignRes.success, true)

    const { data: runsAfterTemplateReassign } = await adminClient
      .from('schedules')
      .select('id, driver_id')
      .eq('template_id', templateId)
      .eq('status', 'scheduled')

    assert.ok(runsAfterTemplateReassign && runsAfterTemplateReassign.length > 0)
    for (const run of runsAfterTemplateReassign) {
      assert.strictEqual(
        run.driver_id,
        driver2Id,
        `Scheduled run ${run.id} must be updated to Driver 2 after template reassignment`
      )
    }

    // Explicitly verify the delayed run was updated to Driver 2
    const { data: verifiedDelayedRun } = await adminClient
      .from('schedules')
      .select('driver_id')
      .eq('id', delayedRun.id)
      .single()
    assert.strictEqual(
      verifiedDelayedRun?.driver_id,
      driver2Id,
      'Delayed active scheduled departure from earlier today must also receive the updated driver'
    )

    // 5c. TEST CRITICAL BUG FIX: Reassign driver from schedule row on recurring series via assignDriverToSchedule.
    // Verifies that sibling future runs AND the template default_driver_id are updated to Driver 1.
    const firstRunId = runsAfterTemplateReassign[0].id
    const schedRowReassign = await assignDriverToSchedule(firstRunId, driver1Id, operatorClient)
    assert.strictEqual(schedRowReassign.success, true)

    // Verify all sibling future runs updated
    const { data: runsAfterRowReassign } = await adminClient
      .from('schedules')
      .select('id, driver_id')
      .eq('template_id', templateId)
      .eq('status', 'scheduled')

    for (const run of runsAfterRowReassign || []) {
      assert.strictEqual(
        run.driver_id,
        driver1Id,
        `Future scheduled run ${run.id} must be synced to Driver 1 after row reassignment`
      )
    }

    // Verify template default_driver_id updated
    const { data: syncedTmpl } = await adminClient
      .from('recurring_schedule_templates')
      .select('default_driver_id')
      .eq('id', templateId)
      .single()

    assert.strictEqual(syncedTmpl?.default_driver_id, driver1Id, 'Template default_driver_id must stay in sync')
  })

  // --- SUBTEST 6: Driver Dashboard Query & Trip Start Authorization ---
  await t.test('6. Driver dashboard visibility filtering and driver_start_trip authorization', async () => {
    // Pick the standalone schedule assigned to Driver 1
    const testSchedId = standaloneScheduleId

    // 6a. Driver 1 queries active trips using the /driver filtering pattern
    const drv1Query = driver1Client
      .from('schedules')
      .select('id, driver_id, status')
      .in('status', ['scheduled', 'in_transit'])
      .eq('driver_id', driver1Id)

    const { data: drv1Trips, error: drv1FetchErr } = await drv1Query
    assert.ifError(drv1FetchErr)
    assert.ok(Array.isArray(drv1Trips))
    assert.ok(drv1Trips.some(t => t.id === testSchedId), 'Driver 1 must see their assigned trip')

    // 6b. Driver 2 queries active trips using the /driver filtering pattern
    const drv2Query = driver2Client
      .from('schedules')
      .select('id, driver_id, status')
      .in('status', ['scheduled', 'in_transit'])
      .eq('driver_id', driver2Id)

    const { data: drv2Trips, error: drv2FetchErr } = await drv2Query
    assert.ifError(drv2FetchErr)
    assert.ok(Array.isArray(drv2Trips))
    assert.ok(
      !drv2Trips.some(t => t.id === testSchedId),
      'Driver 2 must NOT see trip assigned to Driver 1'
    )

    // 6c. Attempt 1: Unauthorized Driver 2 attempts to start Driver 1's trip
    const { data: drv2Res } = await driver2Client.rpc('driver_start_trip', {
      p_schedule_id: testSchedId
    })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res2 = drv2Res as any
    assert.strictEqual(res2?.success, false, 'Unauthorized driver must NOT be allowed to start trip')
    assert.strictEqual(res2?.error, 'Not authorized for this schedule')

    // 6d. Attempt 2: Unauthorized Customer attempts to start Driver 1's trip
    const { data: custRes } = await customerClient.rpc('driver_start_trip', {
      p_schedule_id: testSchedId
    })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const resCust = custRes as any
    assert.strictEqual(resCust?.success, false, 'Unauthorized customer must NOT be allowed to start trip')
    assert.strictEqual(resCust?.error, 'Not authorized for this schedule')

    // 6e. Attempt 3: Assigned Driver 1 starts trip
    const { data: drv1Res, error: drv1RpcError } = await driver1Client.rpc('driver_start_trip', {
      p_schedule_id: testSchedId
    })
    assert.ifError(drv1RpcError)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res1 = drv1Res as any
    assert.strictEqual(res1?.success, true, 'Assigned driver must be authorized to start trip')
    assert.strictEqual(res1?.status, 'in_transit')

    // Verify schedule status in database
    const { data: updatedSched } = await adminClient
      .from('schedules')
      .select('status')
      .eq('id', testSchedId)
      .single()
    assert.strictEqual(updatedSched?.status, 'in_transit')
  })

  // --- SUBTEST 7: Safe Unassignment via Server Actions ---
  await t.test('7. Safe driver unassignment via server actions', async () => {
    // Unassign driver from schedule via assignDriverToSchedule
    const schedUnassignRes = await assignDriverToSchedule(standaloneScheduleId, null, operatorClient)
    assert.strictEqual(schedUnassignRes.success, true)

    const { data: sAfterUnassign } = await adminClient
      .from('schedules')
      .select('driver_id')
      .eq('id', standaloneScheduleId)
      .single()
    assert.strictEqual(sAfterUnassign?.driver_id, null)

    // Unassign default driver from template via assignDriverToTemplate
    const tmplUnassignRes = await assignDriverToTemplate(templateId, null, operatorClient)
    assert.strictEqual(tmplUnassignRes.success, true)

    const { data: tAfterUnassign } = await adminClient
      .from('recurring_schedule_templates')
      .select('default_driver_id')
      .eq('id', templateId)
      .single()
    assert.strictEqual(tAfterUnassign?.default_driver_id, null)

    // Verify future scheduled runs also unassigned
    const { data: runsAfterUnassign } = await adminClient
      .from('schedules')
      .select('driver_id')
      .eq('template_id', templateId)
      .eq('status', 'scheduled')

    for (const run of runsAfterUnassign || []) {
      assert.strictEqual(run.driver_id, null, 'Future runs must be unassigned when template driver is cleared')
    }

    // 7b. Attempt to assign driver to completed schedule -> rejected
    await adminClient.from('schedules').update({
      status: 'completed'
    }).eq('id', standaloneScheduleId)

    const completedAssignRes = await assignDriverToSchedule(standaloneScheduleId, driver1Id, operatorClient)
    assert.strictEqual(completedAssignRes.success, false)
    assert.strictEqual(completedAssignRes.error, 'Cannot reassign driver for a completed or cancelled schedule.')

    const completedUpsertFd = new FormData()
    completedUpsertFd.set('schedule_id', standaloneScheduleId)
    completedUpsertFd.set('driver_id', driver1Id)
    const completedUpsertRes = await upsertSchedule(completedUpsertFd, operatorClient)
    assert.strictEqual(completedUpsertRes.success, false)
    assert.strictEqual(completedUpsertRes.error, 'Cannot update a completed or cancelled schedule.')

    // 7c. Attempt to assign driver to soft-deleted schedule -> rejected with 'Schedule not found.'
    await adminClient.from('schedules').update({
      deleted_at: new Date().toISOString()
    }).eq('id', standaloneScheduleId)

    const softDeletedAssignRes = await assignDriverToSchedule(standaloneScheduleId, driver1Id, operatorClient)
    assert.strictEqual(softDeletedAssignRes.success, false)
    assert.strictEqual(softDeletedAssignRes.error, 'Schedule not found.')

    // 7d. Attempt to assign driver to soft-deleted template -> rejected with 'Template not found.'
    await adminClient.from('recurring_schedule_templates').update({
      deleted_at: new Date().toISOString()
    }).eq('id', templateId)

    const softDeletedTmplRes = await assignDriverToTemplate(templateId, driver1Id, operatorClient)
    assert.strictEqual(softDeletedTmplRes.success, false)
    assert.strictEqual(softDeletedTmplRes.error, 'Template not found.')
  })
})
