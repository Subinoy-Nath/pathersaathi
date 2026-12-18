import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { getPlatformSettings } from '@/lib/platformSettings'
import { getCachedAuthSession } from '@/lib/authServer'
import ServerClient, { OperatorRecord } from './ServerClient'

export const dynamic = 'force-dynamic'

export default async function ServerDashboardPage() {
  const supabase = await createClient()

  // 1. Authenticate user (memoized with PlatformShell)
  const { user, role } = await getCachedAuthSession()

  if (!user) {
    redirect('/login')
  }

  // 2. Verify 'server' role
  if (role !== 'server') {
    return (
      <div className="p-8 text-center min-h-screen bg-[#f8fafb] flex flex-col justify-center items-center pt-20">
        <div className="glass-card max-w-md w-full p-8 rounded-2xl border border-white/40 shadow-xl">
          <span className="material-symbols-outlined text-5xl text-red-600 mb-3">
            admin_panel_settings
          </span>
          <h1 className="text-3xl font-bold text-red-600 mb-3">Unauthorized</h1>
          <p className="text-[#3f4945] text-base">
            Only authorized Server Administrators can access the Server Control Console.
          </p>
          <Link
            href="/"
            className="mt-6 inline-block bg-[#00342b] text-white px-6 py-3 rounded-xl font-semibold hover:bg-[#004d40] transition"
          >
            Return Home
          </Link>
        </div>
      </div>
    )
  }

  // 3. Load profile name, platform settings, operators, and vehicle counts in parallel
  const [profileRes, platformSettings, operatorsRes, vehiclesRes] = await Promise.all([
    supabase.from('users').select('name').eq('id', user.id).single(),
    getPlatformSettings(),
    supabase
      .from('users')
      .select(
        'id, name, email, phone_number, whatsapp_number, role, verification_status, operator_business_details, created_at'
      )
      .eq('role', 'operator')
      .is('deleted_at', null)
      .order('created_at', { ascending: false }),
    supabase
      .from('vehicles')
      .select('id, owner_id')
      .is('deleted_at', null),
  ])

  const vehicleCountByOwner = new Map<string, number>()
  for (const v of vehiclesRes.data || []) {
    if (v.owner_id) {
      vehicleCountByOwner.set(v.owner_id, (vehicleCountByOwner.get(v.owner_id) || 0) + 1)
    }
  }

  const operators: OperatorRecord[] = (operatorsRes.data || []).map((op) => {
    const details =
      op.operator_business_details && typeof op.operator_business_details === 'object'
        ? (op.operator_business_details as { business_name?: string })
        : null

    return {
      id: op.id,
      name: op.name,
      email: op.email,
      phone_number: op.phone_number,
      whatsapp_number: op.whatsapp_number,
      verification_status: op.verification_status as 'unverified' | 'verified' | 'suspended',
      business_name: details?.business_name || '',
      vehicle_count: vehicleCountByOwner.get(op.id) || 0,
      created_at: op.created_at,
    }
  })

  return (
    <ServerClient
      serverAdminName={profileRes.data?.name || 'Server Admin'}
      initialSettings={platformSettings}
      initialOperators={operators}
    />
  )
}
