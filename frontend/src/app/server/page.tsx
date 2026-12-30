import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { getPlatformSettings } from '@/lib/platformSettings'
import { getCachedAuthSession } from '@/lib/authServer'
import ServerClient, { OperatorRecord } from './ServerClient'

export const dynamic = 'force-dynamic'

function getSevenDaysAgoIso(): string {
  const cutoff = new Date()
  cutoff.setDate(cutoff.getDate() - 7)
  return cutoff.toISOString()
}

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
          <p className="text-xs text-[#707975] mt-3 bg-[#f2f4f5] rounded-xl px-3 py-2">
            Currently signed in as <span className="font-semibold text-[#00342b]">{user.email || 'unknown'}</span> ({role || 'unknown'}).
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

  // 3. Load profile name, platform settings, operators, counts, recent notifications, and FAQs in parallel
  const notificationsCutoffIso = getSevenDaysAgoIso()
  const [profileRes, platformSettings, operatorsRes, vehiclesRes, templatesRes, schedulesRes, notificationsRes, faqsRes] = await Promise.all([
    supabase.from('users').select('name').eq('id', user.id).single(),
    getPlatformSettings(),
    supabase
      .from('users')
      .select(
        'id, name, email, phone_number, whatsapp_number, role, verification_status, ban_reason, banned_at, operator_business_details, created_at'
      )
      .eq('role', 'operator')
      .is('deleted_at', null)
      .order('created_at', { ascending: false }),
    supabase
      .from('vehicles')
      .select('id, owner_id')
      .is('deleted_at', null),
    supabase
      .from('recurring_schedule_templates')
      .select('id, operator_id')
      .is('deleted_at', null),
    supabase
      .from('schedules')
      .select('id, vehicle_id')
      .is('deleted_at', null),
    supabase
      .from('server_notifications')
      .select('id, title, message, severity, target_role, link_url, created_at, expires_at')
      .is('recipient_user_id', null)
      .gte('created_at', notificationsCutoffIso)
      .order('created_at', { ascending: false })
      .limit(50),
    supabase
      .from('faqs')
      .select('id, question, answer, display_order, is_active, updated_at')
      .order('display_order', { ascending: true })
      .order('created_at', { ascending: true }),
  ])

  const vehicleCountByOwner = new Map<string, number>()
  const ownerByVehicleId = new Map<string, string>()
  for (const v of vehiclesRes.data || []) {
    if (v.owner_id) {
      ownerByVehicleId.set(v.id, v.owner_id)
      vehicleCountByOwner.set(v.owner_id, (vehicleCountByOwner.get(v.owner_id) || 0) + 1)
    }
  }

  const templateCountByOwner = new Map<string, number>()
  for (const t of templatesRes.data || []) {
    if (t.operator_id) {
      templateCountByOwner.set(t.operator_id, (templateCountByOwner.get(t.operator_id) || 0) + 1)
    }
  }

  const scheduleCountByOwner = new Map<string, number>()
  for (const s of schedulesRes.data || []) {
    const ownerId = ownerByVehicleId.get(s.vehicle_id)
    if (ownerId) {
      scheduleCountByOwner.set(ownerId, (scheduleCountByOwner.get(ownerId) || 0) + 1)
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
      ban_reason: op.ban_reason || null,
      banned_at: op.banned_at || null,
      business_name: details?.business_name || '',
      vehicle_count: vehicleCountByOwner.get(op.id) || 0,
      template_count: templateCountByOwner.get(op.id) || 0,
      schedule_count: scheduleCountByOwner.get(op.id) || 0,
      created_at: op.created_at,
    }
  })

  return (
    <ServerClient
      serverAdminName={profileRes.data?.name || 'Server Admin'}
      initialSettings={platformSettings}
      initialOperators={operators}
      initialNotifications={
        (notificationsRes.data || []).map((n) => ({
          ...n,
          severity: n.severity as 'info' | 'warning' | 'critical' | 'success',
          target_role: n.target_role as 'all' | 'customer' | 'operator' | 'driver',
        }))
      }
      initialFaqs={faqsRes.data || []}
    />
  )
}
