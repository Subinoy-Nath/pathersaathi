'use client'

import { useState, useMemo } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import type { PlatformSettings, HeaderNoticeVariant } from '@/lib/platformSettingsShared'
import {
  addOperator,
  updateOperatorStatus,
  updateOperatorDetails,
  updatePlatformControls,
} from './actions'

export interface OperatorRecord {
  id: string
  name: string
  email: string | null
  phone_number: string | null
  whatsapp_number: string | null
  verification_status: 'unverified' | 'verified' | 'suspended'
  business_name: string
  vehicle_count: number
  created_at: string
}

interface ServerClientProps {
  serverAdminName: string
  initialSettings: PlatformSettings
  initialOperators: OperatorRecord[]
}

const NOTICE_VARIANT_STYLES: Record<
  HeaderNoticeVariant,
  { label: string; previewClass: string; badgeClass: string; icon: string }
> = {
  info: {
    label: 'Info (Blue)',
    previewClass: 'bg-[#006493] text-white border-[#004d40]/20',
    badgeClass: 'bg-sky-100 text-sky-800',
    icon: 'campaign',
  },
  warning: {
    label: 'Warning (Amber)',
    previewClass: 'bg-amber-500 text-amber-950 border-amber-600/30',
    badgeClass: 'bg-amber-100 text-amber-900',
    icon: 'warning',
  },
  critical: {
    label: 'Critical (Red)',
    previewClass: 'bg-red-600 text-white border-red-700/30',
    badgeClass: 'bg-red-100 text-red-800',
    icon: 'report',
  },
  success: {
    label: 'Success (Emerald)',
    previewClass: 'bg-[#004d40] text-white border-emerald-700/30',
    badgeClass: 'bg-emerald-100 text-emerald-800',
    icon: 'check_circle',
  },
}

export default function ServerClient({
  serverAdminName,
  initialSettings,
  initialOperators,
}: ServerClientProps) {
  const router = useRouter()
  const [activeSection, setActiveSection] = useState<'controls' | 'operators'>('controls')

  // Platform Operations Controls state
  const [ticketEnabled, setTicketEnabled] = useState(initialSettings.ticket_booking_enabled)
  const [ticketMessage, setTicketMessage] = useState(
    initialSettings.ticket_booking_unavailable_message
  )
  const [wholeBusEnabled, setWholeBusEnabled] = useState(initialSettings.whole_bus_booking_enabled)
  const [wholeBusMessage, setWholeBusMessage] = useState(
    initialSettings.whole_bus_booking_unavailable_message
  )
  const [maintenanceMode, setMaintenanceMode] = useState(initialSettings.maintenance_mode)
  const [maintenanceTitle, setMaintenanceTitle] = useState(initialSettings.maintenance_title)
  const [maintenanceMessage, setMaintenanceMessage] = useState(initialSettings.maintenance_message)
  const [headerNoticeEnabled, setHeaderNoticeEnabled] = useState(
    initialSettings.header_notice_enabled
  )
  const [headerNoticeMessage, setHeaderNoticeMessage] = useState(
    initialSettings.header_notice_message
  )
  const [headerNoticeVariant, setHeaderNoticeVariant] = useState<HeaderNoticeVariant>(
    initialSettings.header_notice_variant
  )
  const [savingControls, setSavingControls] = useState(false)

  // Operator Management state
  const [operatorSearch, setOperatorSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'verified' | 'suspended' | 'unverified'>(
    'all'
  )
  const [showAddModal, setShowAddModal] = useState(false)
  const [addMode, setAddMode] = useState<'create' | 'promote'>('create')
  const [showPassword, setShowPassword] = useState(false)
  const [addingOperator, setAddingOperator] = useState(false)

  const [editingOperator, setEditingOperator] = useState<OperatorRecord | null>(null)
  const [savingEdit, setSavingEdit] = useState(false)
  const [statusActionId, setStatusActionId] = useState<string | null>(null)

  const filteredOperators = useMemo(() => {
    const q = operatorSearch.trim().toLowerCase()
    return initialOperators.filter((op) => {
      if (statusFilter !== 'all' && op.verification_status !== statusFilter) return false
      if (!q) return true
      return (
        op.name.toLowerCase().includes(q) ||
        (op.email || '').toLowerCase().includes(q) ||
        (op.phone_number || '').toLowerCase().includes(q) ||
        op.business_name.toLowerCase().includes(q)
      )
    })
  }, [initialOperators, operatorSearch, statusFilter])

  const verifiedCount = useMemo(
    () => initialOperators.filter((o) => o.verification_status === 'verified').length,
    [initialOperators]
  )

  const saveControls = async (overrides?: Partial<PlatformSettings>): Promise<boolean> => {
    setSavingControls(true)
    try {
      const payload = {
        ticket_booking_enabled: overrides?.ticket_booking_enabled ?? ticketEnabled,
        ticket_booking_unavailable_message:
          overrides?.ticket_booking_unavailable_message ?? ticketMessage,
        whole_bus_booking_enabled: overrides?.whole_bus_booking_enabled ?? wholeBusEnabled,
        whole_bus_booking_unavailable_message:
          overrides?.whole_bus_booking_unavailable_message ?? wholeBusMessage,
        maintenance_mode: overrides?.maintenance_mode ?? maintenanceMode,
        maintenance_title: overrides?.maintenance_title ?? maintenanceTitle,
        maintenance_message: overrides?.maintenance_message ?? maintenanceMessage,
        header_notice_enabled: overrides?.header_notice_enabled ?? headerNoticeEnabled,
        header_notice_message: overrides?.header_notice_message ?? headerNoticeMessage,
        header_notice_variant: overrides?.header_notice_variant ?? headerNoticeVariant,
      }

      const res = await updatePlatformControls(payload)
      if (res.success) {
        toast.success(res.message || 'Operations settings updated!')
        router.refresh()
        return true
      }
      toast.error(res.error || 'Failed to update settings.')
      return false
    } catch (err) {
      console.error('[saveControls]', err)
      const errMsg = err instanceof Error ? err.message : ''
      if (
        errMsg.includes('Failed to find Server Action') ||
        errMsg.includes('UnrecognizedActionError') ||
        errMsg.includes('older or newer deployment')
      ) {
        toast.error('This page is out of date after an update. Refresh the page and try again.')
      } else {
        toast.error('Could not save controls right now. Please refresh and try again.')
      }
      return false
    } finally {
      setSavingControls(false)
    }
  }

  const handleQuickToggle = async (
    field:
      | 'ticket_booking_enabled'
      | 'whole_bus_booking_enabled'
      | 'maintenance_mode'
      | 'header_notice_enabled',
    nextVal: boolean
  ) => {
    if (field === 'header_notice_enabled' && nextVal && !headerNoticeMessage.trim()) {
      setHeaderNoticeEnabled(true)
      toast.info('Enter a message for the header line and click Save All Controls.')
      return
    }

    const prevVal =
      field === 'ticket_booking_enabled'
        ? ticketEnabled
        : field === 'whole_bus_booking_enabled'
        ? wholeBusEnabled
        : field === 'maintenance_mode'
        ? maintenanceMode
        : headerNoticeEnabled

    if (field === 'ticket_booking_enabled') setTicketEnabled(nextVal)
    if (field === 'whole_bus_booking_enabled') setWholeBusEnabled(nextVal)
    if (field === 'maintenance_mode') setMaintenanceMode(nextVal)
    if (field === 'header_notice_enabled') setHeaderNoticeEnabled(nextVal)

    const ok = await saveControls({ [field]: nextVal })
    if (!ok) {
      if (field === 'ticket_booking_enabled') setTicketEnabled(prevVal)
      if (field === 'whole_bus_booking_enabled') setWholeBusEnabled(prevVal)
      if (field === 'maintenance_mode') setMaintenanceMode(prevVal)
      if (field === 'header_notice_enabled') setHeaderNoticeEnabled(prevVal)
    }
  }

  const handleAddOperatorSubmit = async (formData: FormData) => {
    setAddingOperator(true)
    try {
      formData.set('mode', addMode)
      const res = await addOperator(formData)
      if (res.success) {
        toast.success(res.message || 'Operator added!')
        setShowAddModal(false)
        router.refresh()
      } else {
        toast.error(res.error || 'Could not add operator.')
      }
    } catch {
      toast.error('Unexpected error creating operator.')
    } finally {
      setAddingOperator(false)
    }
  }

  const handleStatusChange = async (
    operatorId: string,
    nextStatus: 'verified' | 'suspended' | 'unverified'
  ) => {
    setStatusActionId(operatorId)
    try {
      const res = await updateOperatorStatus(operatorId, nextStatus)
      if (res.success) {
        toast.success(res.message || 'Operator status updated.')
        router.refresh()
      } else {
        toast.error(res.error || 'Failed to update status.')
      }
    } catch {
      toast.error('Unexpected error updating status.')
    } finally {
      setStatusActionId(null)
    }
  }

  const handleEditSubmit = async (formData: FormData) => {
    setSavingEdit(true)
    try {
      const res = await updateOperatorDetails(formData)
      if (res.success) {
        toast.success(res.message || 'Operator details updated.')
        setEditingOperator(null)
        router.refresh()
      } else {
        toast.error(res.error || 'Could not update operator.')
      }
    } catch {
      toast.error('Unexpected error updating operator.')
    } finally {
      setSavingEdit(false)
    }
  }

  const previewStyle = NOTICE_VARIANT_STYLES[headerNoticeVariant] || NOTICE_VARIANT_STYLES.info

  return (
    <div className="bg-[#f8fafb] text-[#191c1d] min-h-screen pt-20">
      <div className="flex min-h-[calc(100vh-80px)]">
        {/* Sidebar Navigation (Desktop) — mirrors OperatorDashboard */}
        <aside className="hidden md:flex flex-col sticky top-20 h-[calc(100vh-80px)] overflow-y-auto w-80 bg-white p-4 space-y-4 border-r border-[#bfc9c4]/20 shadow-sm z-10">
          <div className="flex flex-col gap-1 p-4 bg-[#f2f4f5] rounded-xl mb-4">
            <span className="text-xl font-bold text-[#00342b]">Server</span>
            <span className="text-sm font-semibold text-[#3f4945]">Pather Saathi Control</span>
          </div>

          <nav className="flex flex-col space-y-1">
            <button
              type="button"
              onClick={() => setActiveSection('controls')}
              className={`flex items-center gap-3 px-4 py-3 rounded-lg transition-all ease-in-out text-left ${
                activeSection === 'controls'
                  ? 'bg-[#00affe] text-[#003f5f] font-bold'
                  : 'text-[#3f4945] hover:bg-[#e6e8e9] hover:translate-x-1 duration-300'
              }`}
            >
              <span className="material-symbols-outlined">tune</span>
              <span className="text-sm">Operations Control</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveSection('operators')}
              className={`flex items-center gap-3 px-4 py-3 rounded-lg transition-all ease-in-out text-left ${
                activeSection === 'operators'
                  ? 'bg-[#00affe] text-[#003f5f] font-bold'
                  : 'text-[#3f4945] hover:bg-[#e6e8e9] hover:translate-x-1 duration-300'
              }`}
            >
              <span className="material-symbols-outlined">group_add</span>
              <span className="text-sm">Operators ({initialOperators.length})</span>
            </button>

            <Link
              href="/"
              className="flex items-center gap-3 px-4 py-3 text-[#3f4945] hover:bg-[#e6e8e9] rounded-lg hover:translate-x-1 duration-300"
            >
              <span className="material-symbols-outlined">public</span>
              <span className="text-sm">Live Site</span>
            </Link>
          </nav>

          {/* Live Status Summary in Sidebar */}
          <div className="mt-auto p-4 rounded-xl bg-[#f8fafb] border border-[#bfc9c4]/30 space-y-2.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#3f4945]">
              Live Platform State
            </p>
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#3f4945]">Maintenance</span>
              <span
                className={`font-bold px-2 py-0.5 rounded-full ${
                  maintenanceMode ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'
                }`}
              >
                {maintenanceMode ? 'Active' : 'Online'}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#3f4945]">Ticket Booking</span>
              <span
                className={`font-bold px-2 py-0.5 rounded-full ${
                  ticketEnabled ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-800'
                }`}
              >
                {ticketEnabled ? 'Available' : 'Paused'}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#3f4945]">Whole Bus</span>
              <span
                className={`font-bold px-2 py-0.5 rounded-full ${
                  wholeBusEnabled ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-800'
                }`}
              >
                {wholeBusEnabled ? 'Available' : 'Paused'}
              </span>
            </div>
          </div>
        </aside>

        {/* Main Content Area */}
        <main className="flex-1 min-w-0 p-4 md:p-8 space-y-8">
          {/* Header Section */}
          <header className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div>
              <h1 className="text-3xl lg:text-4xl font-bold text-[#00342b]">
                Server Control Console
              </h1>
              <p className="text-base font-medium text-[#3f4945] mt-1">
                Welcome back, <span className="font-bold text-[#00342b]">{serverAdminName}</span>
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link
                href="/"
                className="glass-card flex items-center gap-2 px-5 py-2.5 rounded-xl text-[#00342b] border border-[#00342b]/10 hover:bg-[#004d40]/5 transition-all"
              >
                <span className="material-symbols-outlined text-[20px]">visibility</span>
                <span className="font-semibold text-sm">Live Site</span>
              </Link>
              <button
                type="button"
                onClick={() => {
                  setActiveSection('operators')
                  setShowAddModal(true)
                }}
                className="bg-gradient-to-r from-[#004d40] to-[#00affe] text-white px-6 py-2.5 rounded-xl font-bold shadow-lg hover:shadow-xl hover:scale-[1.02] active:scale-95 transition-all flex items-center gap-2"
              >
                <span className="material-symbols-outlined text-[20px]">person_add</span>
                Add Operator
              </button>
            </div>
          </header>

          {/* Mobile Section Switcher */}
          <div className="flex md:hidden gap-2 bg-white p-1.5 rounded-xl border border-[#bfc9c4]/30 shadow-xs">
            <button
              type="button"
              onClick={() => setActiveSection('controls')}
              className={`flex-1 py-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition ${
                activeSection === 'controls'
                  ? 'bg-[#00affe] text-[#003f5f]'
                  : 'text-[#3f4945]'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">tune</span>
              Operations
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('operators')}
              className={`flex-1 py-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition ${
                activeSection === 'operators'
                  ? 'bg-[#00affe] text-[#003f5f]'
                  : 'text-[#3f4945]'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">group_add</span>
              Operators ({initialOperators.length})
            </button>
          </div>

          {/* Overview Status Cards */}
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="glass-card electric-glow p-5 rounded-xl border border-white/40 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-[#3f4945]">
                  Ticket Booking
                </span>
                <span className="material-symbols-outlined text-[#006493]">
                  confirmation_number
                </span>
              </div>
              <div className="text-xl font-bold text-[#00342b]">
                {ticketEnabled ? 'Available' : 'Temporarily Unavailable'}
              </div>
              <span
                className={`text-xs font-bold inline-flex items-center gap-1.5 ${
                  ticketEnabled ? 'text-green-600' : 'text-amber-700'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    ticketEnabled ? 'bg-green-500 animate-pulse' : 'bg-amber-500'
                  }`}
                />
                {ticketEnabled ? 'Accepting seat bookings' : 'Paused by server'}
              </span>
            </div>

            <div className="glass-card electric-glow p-5 rounded-xl border border-white/40 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-[#3f4945]">
                  Whole Bus Booking
                </span>
                <span className="material-symbols-outlined text-[#006493]">directions_bus</span>
              </div>
              <div className="text-xl font-bold text-[#00342b]">
                {wholeBusEnabled ? 'Available' : 'Temporarily Unavailable'}
              </div>
              <span
                className={`text-xs font-bold inline-flex items-center gap-1.5 ${
                  wholeBusEnabled ? 'text-green-600' : 'text-amber-700'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    wholeBusEnabled ? 'bg-green-500 animate-pulse' : 'bg-amber-500'
                  }`}
                />
                {wholeBusEnabled ? 'Accepting charters' : 'Paused by server'}
              </span>
            </div>

            <div className="glass-card electric-glow p-5 rounded-xl border border-white/40 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-[#3f4945]">
                  Server Maintenance
                </span>
                <span className="material-symbols-outlined text-[#006493]">build_circle</span>
              </div>
              <div className="text-xl font-bold text-[#00342b]">
                {maintenanceMode ? 'Under Maintenance' : 'Live & Online'}
              </div>
              <span
                className={`text-xs font-bold inline-flex items-center gap-1.5 ${
                  maintenanceMode ? 'text-red-600' : 'text-green-600'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    maintenanceMode ? 'bg-red-500 animate-pulse' : 'bg-green-500 animate-pulse'
                  }`}
                />
                {maintenanceMode ? 'Public site locked' : 'Normal operations'}
              </span>
            </div>

            <div className="glass-card electric-glow p-5 rounded-xl border border-white/40 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-[#3f4945]">
                  Verified Operators
                </span>
                <span className="material-symbols-outlined text-[#006493]">verified_user</span>
              </div>
              <div className="text-xl font-bold text-[#00342b]">
                {verifiedCount} / {initialOperators.length}
              </div>
              <span className="text-xs font-semibold text-[#3f4945]">
                Active platform partners
              </span>
            </div>
          </section>

          {activeSection === 'controls' ? (
            /* OPERATIONS CONTROL PANEL */
            <section className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-xl font-bold text-[#00342b]">
                    Operations & Availability Controls
                  </h2>
                  <p className="text-sm text-[#3f4945]">
                    Changes sync live to visitors and are enforced across all booking endpoints.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={savingControls}
                  onClick={() => saveControls()}
                  className="button-gradient text-white px-6 py-2.5 rounded-xl font-bold text-sm shadow-md hover:opacity-90 transition disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                  <span className={`material-symbols-outlined text-[18px] ${savingControls ? 'animate-spin' : ''}`}>
                    {savingControls ? 'progress_activity' : 'save'}
                  </span>
                  {savingControls ? 'Processing...' : 'Save All Controls'}
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Card 1: Ticket Booking Availability */}
                <div className="glass-card rounded-2xl border border-white/40 p-6 shadow-xl shadow-[#00342b]/5 space-y-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <div className="w-11 h-11 rounded-xl bg-[#e2f1ec] text-[#004d40] flex items-center justify-center shrink-0">
                        <span className="material-symbols-outlined">confirmation_number</span>
                      </div>
                      <div>
                        <h3 className="text-lg font-bold text-[#00342b]">Ticket Booking</h3>
                        <p className="text-xs text-[#3f4945]">
                          Toggle individual seat search and ticket booking on the homepage.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={savingControls}
                      onClick={() => handleQuickToggle('ticket_booking_enabled', !ticketEnabled)}
                      className={`px-4 py-2 rounded-xl text-xs font-bold transition shadow-xs shrink-0 flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed ${
                        ticketEnabled
                          ? 'bg-green-100 text-green-800 hover:bg-green-200'
                          : 'bg-amber-100 text-amber-900 hover:bg-amber-200'
                      }`}
                    >
                      {savingControls && (
                        <span className="material-symbols-outlined animate-spin text-[15px]">progress_activity</span>
                      )}
                      {savingControls
                        ? 'Processing...'
                        : ticketEnabled
                        ? 'Available (Click to Pause)'
                        : 'Unavailable (Click to Enable)'}
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-[#3f4945]">
                      Temporarily Unavailable Message
                    </label>
                    <textarea
                      rows={2}
                      value={ticketMessage}
                      onChange={(e) => setTicketMessage(e.target.value)}
                      placeholder="Message shown when ticket booking is paused..."
                      className="w-full rounded-xl border border-[#bfc9c4] bg-white px-3.5 py-2.5 text-sm text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
                    />
                  </div>
                </div>

                {/* Card 2: Whole Bus Booking Availability */}
                <div className="glass-card rounded-2xl border border-white/40 p-6 shadow-xl shadow-[#00342b]/5 space-y-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <div className="w-11 h-11 rounded-xl bg-[#e2f1ec] text-[#004d40] flex items-center justify-center shrink-0">
                        <span className="material-symbols-outlined">directions_bus</span>
                      </div>
                      <div>
                        <h3 className="text-lg font-bold text-[#00342b]">Whole Bus Booking</h3>
                        <p className="text-xs text-[#3f4945]">
                          Toggle charter / whole-bus requests without affecting seat tickets.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={savingControls}
                      onClick={() =>
                        handleQuickToggle('whole_bus_booking_enabled', !wholeBusEnabled)
                      }
                      className={`px-4 py-2 rounded-xl text-xs font-bold transition shadow-xs shrink-0 flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed ${
                        wholeBusEnabled
                          ? 'bg-green-100 text-green-800 hover:bg-green-200'
                          : 'bg-amber-100 text-amber-900 hover:bg-amber-200'
                      }`}
                    >
                      {savingControls && (
                        <span className="material-symbols-outlined animate-spin text-[15px]">progress_activity</span>
                      )}
                      {savingControls
                        ? 'Processing...'
                        : wholeBusEnabled
                        ? 'Available (Click to Pause)'
                        : 'Unavailable (Click to Enable)'}
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-[#3f4945]">
                      Temporarily Unavailable Message
                    </label>
                    <textarea
                      rows={2}
                      value={wholeBusMessage}
                      onChange={(e) => setWholeBusMessage(e.target.value)}
                      placeholder="Message shown when whole bus booking is paused..."
                      className="w-full rounded-xl border border-[#bfc9c4] bg-white px-3.5 py-2.5 text-sm text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
                    />
                  </div>
                </div>

                {/* Card 3: Server Maintenance Mode */}
                <div
                  className={`glass-card rounded-2xl border p-6 shadow-xl space-y-4 ${
                    maintenanceMode
                      ? 'border-red-300 bg-red-50/40 shadow-red-500/5'
                      : 'border-white/40 shadow-[#00342b]/5'
                  }`}
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <div
                        className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                          maintenanceMode
                            ? 'bg-red-100 text-red-700'
                            : 'bg-[#e2f1ec] text-[#004d40]'
                        }`}
                      >
                        <span className="material-symbols-outlined">engineering</span>
                      </div>
                      <div>
                        <h3 className="text-lg font-bold text-[#00342b]">
                          Server Under Maintenance
                        </h3>
                        <p className="text-xs text-[#3f4945]">
                          Replaces public & operator pages with a maintenance screen. Server &
                          login routes stay open.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={savingControls}
                      onClick={() => handleQuickToggle('maintenance_mode', !maintenanceMode)}
                      className={`px-4 py-2 rounded-xl text-xs font-bold transition shadow-xs shrink-0 flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed ${
                        maintenanceMode
                          ? 'bg-red-600 text-white hover:bg-red-700'
                          : 'bg-[#e6e8e9] text-[#00342b] hover:bg-[#d8dbdc]'
                      }`}
                    >
                      {savingControls && (
                        <span className="material-symbols-outlined animate-spin text-[15px]">progress_activity</span>
                      )}
                      {savingControls
                        ? 'Processing...'
                        : maintenanceMode
                        ? 'Maintenance ON (Turn Off)'
                        : 'Turn Maintenance ON'}
                    </button>
                  </div>

                  <div className="space-y-3">
                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-[#3f4945]">
                        Maintenance Title
                      </label>
                      <input
                        type="text"
                        value={maintenanceTitle}
                        onChange={(e) => setMaintenanceTitle(e.target.value)}
                        className="w-full rounded-xl border border-[#bfc9c4] bg-white px-3.5 py-2 text-sm text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-[#3f4945]">
                        Maintenance Message
                      </label>
                      <textarea
                        rows={2}
                        value={maintenanceMessage}
                        onChange={(e) => setMaintenanceMessage(e.target.value)}
                        className="w-full rounded-xl border border-[#bfc9c4] bg-white px-3.5 py-2.5 text-sm text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
                      />
                    </div>
                  </div>
                </div>

                {/* Card 4: Header Announcement Line */}
                <div className="glass-card rounded-2xl border border-white/40 p-6 shadow-xl shadow-[#00342b]/5 space-y-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <div className="w-11 h-11 rounded-xl bg-[#e2f1ec] text-[#004d40] flex items-center justify-center shrink-0">
                        <span className="material-symbols-outlined">campaign</span>
                      </div>
                      <div>
                        <h3 className="text-lg font-bold text-[#00342b]">
                          Line Below Header
                        </h3>
                        <p className="text-xs text-[#3f4945]">
                          Display a live announcement strip directly beneath the site header.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={savingControls}
                      onClick={() =>
                        handleQuickToggle('header_notice_enabled', !headerNoticeEnabled)
                      }
                      className={`px-4 py-2 rounded-xl text-xs font-bold transition shadow-xs shrink-0 flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed ${
                        headerNoticeEnabled
                          ? 'bg-[#00affe] text-[#003f5f] hover:opacity-90'
                          : 'bg-[#e6e8e9] text-[#3f4945] hover:bg-[#d8dbdc]'
                      }`}
                    >
                      {savingControls && (
                        <span className="material-symbols-outlined animate-spin text-[15px]">progress_activity</span>
                      )}
                      {savingControls
                        ? 'Processing...'
                        : headerNoticeEnabled
                        ? 'Visible (Click to Hide)'
                        : 'Hidden (Click to Show)'}
                    </button>
                  </div>

                  <div className="space-y-3">
                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-[#3f4945]">
                        Header Message Text
                      </label>
                      <input
                        type="text"
                        maxLength={180}
                        value={headerNoticeMessage}
                        onChange={(e) => setHeaderNoticeMessage(e.target.value)}
                        placeholder="E.g., Special Puja buses running Silchar ↔ Sribhumi today!"
                        className="w-full rounded-xl border border-[#bfc9c4] bg-white px-3.5 py-2 text-sm text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-[#3f4945]">Style</label>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {(Object.keys(NOTICE_VARIANT_STYLES) as HeaderNoticeVariant[]).map(
                          (variant) => (
                            <button
                              key={variant}
                              type="button"
                              onClick={() => setHeaderNoticeVariant(variant)}
                              className={`px-3 py-2 rounded-xl text-xs font-bold border transition ${
                                headerNoticeVariant === variant
                                  ? 'border-[#00affe] ring-2 ring-[#00affe]/40 ' +
                                    NOTICE_VARIANT_STYLES[variant].badgeClass
                                  : 'border-[#bfc9c4]/50 bg-white text-[#3f4945] hover:bg-gray-50'
                              }`}
                            >
                              {NOTICE_VARIANT_STYLES[variant].label}
                            </button>
                          )
                        )}
                      </div>
                    </div>

                    {/* Live Preview */}
                    <div className="space-y-1">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#3f4945]">
                        Preview
                      </span>
                      <div
                        className={`w-full px-4 py-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 ${previewStyle.previewClass}`}
                      >
                        <span className="material-symbols-outlined text-[16px]">
                          {previewStyle.icon}
                        </span>
                        <span className="truncate">
                          {headerNoticeMessage.trim() ||
                            'Your header announcement message will appear here...'}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          ) : (
            /* OPERATOR MANAGEMENT PANEL */
            <section className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h2 className="text-xl font-bold text-[#00342b]">Operator Directory</h2>
                  <p className="text-sm text-[#3f4945]">
                    Add new operators, promote existing users, or manage partner verification.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <span className="material-symbols-outlined text-[18px] text-[#3f4945] absolute left-3 top-1/2 -translate-y-1/2">
                      search
                    </span>
                    <input
                      type="text"
                      value={operatorSearch}
                      onChange={(e) => setOperatorSearch(e.target.value)}
                      placeholder="Search name, email, phone..."
                      className="pl-9 pr-3 py-2 rounded-xl border border-[#bfc9c4] bg-white text-sm text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
                    />
                  </div>
                  <select
                    value={statusFilter}
                    onChange={(e) =>
                      setStatusFilter(
                        e.target.value as 'all' | 'verified' | 'suspended' | 'unverified'
                      )
                    }
                    className="px-3 py-2 rounded-xl border border-[#bfc9c4] bg-white text-sm font-medium text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
                  >
                    <option value="all">All Status</option>
                    <option value="verified">Verified</option>
                    <option value="suspended">Suspended</option>
                    <option value="unverified">Unverified</option>
                  </select>
                </div>
              </div>

              <div className="glass-card rounded-2xl border border-white/40 overflow-hidden shadow-xl shadow-[#00342b]/5">
                <div className="overflow-x-auto glass-scroll">
                  <table className="w-full text-left border-collapse block md:table">
                    <thead className="hidden md:table-header-group">
                      <tr className="bg-[#e6e8e9] border-b border-[#bfc9c4]/50">
                        <th className="px-6 py-4 text-sm text-[#00342b] font-bold uppercase tracking-wider">
                          Operator
                        </th>
                        <th className="px-6 py-4 text-sm text-[#00342b] font-bold uppercase tracking-wider">
                          Contact
                        </th>
                        <th className="px-6 py-4 text-sm text-[#00342b] font-bold text-center uppercase tracking-wider">
                          Vehicles
                        </th>
                        <th className="px-6 py-4 text-sm text-[#00342b] font-bold uppercase tracking-wider">
                          Status
                        </th>
                        <th className="px-6 py-4 text-sm text-[#00342b] font-bold uppercase tracking-wider">
                          Actions
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#bfc9c4]/20 block w-full md:table-row-group">
                      {filteredOperators.length === 0 ? (
                        <tr className="block w-full md:table-row">
                          <td colSpan={5} className="py-16 text-center block w-full md:table-cell">
                            <div className="flex flex-col items-center justify-center gap-3">
                              <div className="w-16 h-16 rounded-full bg-[#e2f1ec] flex items-center justify-center">
                                <span className="material-symbols-outlined text-3xl text-[#006493]">
                                  group_add
                                </span>
                              </div>
                              <h3 className="text-lg font-bold text-[#00342b]">
                                No Operators Found
                              </h3>
                              <p className="text-sm text-[#3f4945] max-w-md">
                                Add a new operator or adjust your search filter.
                              </p>
                            </div>
                          </td>
                        </tr>
                      ) : (
                        filteredOperators.map((op) => {
                          const initials = op.name.substring(0, 2).toUpperCase()
                          const isBusy = statusActionId === op.id
                          return (
                            <tr
                              key={op.id}
                              className="hover:bg-[#00342b]/5 transition-colors block w-full md:table-row bg-white/50 md:bg-transparent p-4 md:p-0 mb-3 md:mb-0 rounded-2xl md:rounded-none"
                            >
                              <td className="px-0 md:px-6 py-2 md:py-4 block md:table-cell">
                                <div className="flex items-center gap-3">
                                  <div className="w-9 h-9 rounded-full bg-[#afefdd] flex items-center justify-center text-[#00201a] font-bold text-xs shrink-0">
                                    {initials}
                                  </div>
                                  <div>
                                    <div className="font-bold text-sm text-[#00342b]">
                                      {op.name}
                                    </div>
                                    {op.business_name && (
                                      <div className="text-xs text-[#3f4945]">
                                        {op.business_name}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </td>
                              <td className="px-0 md:px-6 py-2 md:py-4 block md:table-cell text-xs text-[#3f4945] space-y-0.5">
                                <div className="font-medium text-[#191c1d]">
                                  {op.email || 'No email'}
                                </div>
                                <div>Phone: {op.phone_number || 'N/A'}</div>
                                <div>WhatsApp: {op.whatsapp_number || 'N/A'}</div>
                              </td>
                              <td className="px-0 md:px-6 py-2 md:py-4 block md:table-cell md:text-center">
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#f2f4f5] text-[#00342b] text-xs font-bold">
                                  {op.vehicle_count} Bus{op.vehicle_count === 1 ? '' : 'es'}
                                </span>
                              </td>
                              <td className="px-0 md:px-6 py-2 md:py-4 block md:table-cell">
                                <span
                                  className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider ${
                                    op.verification_status === 'verified'
                                      ? 'bg-green-100 text-green-700'
                                      : op.verification_status === 'suspended'
                                      ? 'bg-red-100 text-red-700'
                                      : 'bg-yellow-100 text-yellow-800'
                                  }`}
                                >
                                  {op.verification_status}
                                </span>
                              </td>
                              <td className="px-0 md:px-6 py-2 md:py-4 block md:table-cell">
                                <div className="flex flex-wrap items-center gap-2">
                                  {op.verification_status !== 'verified' && (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => handleStatusChange(op.id, 'verified')}
                                      className="px-3 py-1.5 rounded-lg bg-green-600 text-white text-xs font-bold hover:bg-green-700 transition disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-1"
                                    >
                                      {isBusy && (
                                        <span className="material-symbols-outlined animate-spin text-[14px]">progress_activity</span>
                                      )}
                                      {isBusy ? 'Processing...' : 'Verify'}
                                    </button>
                                  )}
                                  {op.verification_status !== 'suspended' && (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => handleStatusChange(op.id, 'suspended')}
                                      className="px-3 py-1.5 rounded-lg bg-red-100 text-red-700 text-xs font-bold hover:bg-red-200 transition disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-1"
                                    >
                                      {isBusy && (
                                        <span className="material-symbols-outlined animate-spin text-[14px]">progress_activity</span>
                                      )}
                                      {isBusy ? 'Processing...' : 'Suspend'}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setEditingOperator(op)}
                                    className="px-3 py-1.5 rounded-lg bg-[#e6e8e9] text-[#00342b] text-xs font-bold hover:bg-[#d8dbdc] transition"
                                  >
                                    Edit
                                  </button>
                                </div>
                              </td>
                            </tr>
                          )
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}
        </main>
      </div>

      {/* Add Operator Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-[100] bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full shadow-2xl border border-white/60 overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 bg-[#f8fafb] border-b border-[#bfc9c4]/30">
              <h3 className="text-lg font-bold text-[#00342b]">Add Operator</h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-200/70 transition"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            {/* Mode Switch Tabs */}
            <div className="flex border-b border-[#bfc9c4]/30">
              <button
                type="button"
                onClick={() => setAddMode('create')}
                className={`flex-1 py-3 text-xs font-bold transition ${
                  addMode === 'create' ? 'tab-active bg-[#f8fafb]' : 'text-[#3f4945]'
                }`}
              >
                Create New Account
              </button>
              <button
                type="button"
                onClick={() => setAddMode('promote')}
                className={`flex-1 py-3 text-xs font-bold transition ${
                  addMode === 'promote' ? 'tab-active bg-[#f8fafb]' : 'text-[#3f4945]'
                }`}
              >
                Promote Existing User
              </button>
            </div>

            <form action={handleAddOperatorSubmit} className="p-6 space-y-4">
              {addMode === 'create' ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-[#3f4945]">Full Name *</label>
                      <input
                        name="name"
                        required
                        placeholder="e.g., Rahul Sharma"
                        className="w-full rounded-xl border border-[#bfc9c4] px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#00affe]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-[#3f4945]">
                        Business / Travels Name
                      </label>
                      <input
                        name="business_name"
                        placeholder="e.g., Barak Travels"
                        className="w-full rounded-xl border border-[#bfc9c4] px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#00affe]"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-[#3f4945]">Email *</label>
                    <input
                      name="email"
                      type="email"
                      required
                      placeholder="operator@example.com"
                      className="w-full rounded-xl border border-[#bfc9c4] px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#00affe]"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-[#3f4945]">Phone Number</label>
                      <input
                        name="phone_number"
                        placeholder="+91 9876543210"
                        className="w-full rounded-xl border border-[#bfc9c4] px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#00affe]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-[#3f4945]">
                        WhatsApp Number
                      </label>
                      <input
                        name="whatsapp_number"
                        placeholder="Defaults to phone"
                        className="w-full rounded-xl border border-[#bfc9c4] px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#00affe]"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-[#3f4945]">
                      Initial Password * (min 8 chars)
                    </label>
                    <div className="relative">
                      <input
                        name="password"
                        type={showPassword ? 'text' : 'password'}
                        minLength={8}
                        required
                        placeholder="••••••••"
                        className="w-full rounded-xl border border-[#bfc9c4] px-3.5 py-2.5 pr-10 text-sm outline-none focus:ring-2 focus:ring-[#00affe]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500"
                      >
                        <span className="material-symbols-outlined text-[18px]">
                          {showPassword ? 'visibility_off' : 'visibility'}
                        </span>
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-[#3f4945]">
                      User Email or Phone Number *
                    </label>
                    <input
                      name="identifier"
                      required
                      placeholder="user@example.com or +919876543210"
                      className="w-full rounded-xl border border-[#bfc9c4] px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#00affe]"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-[#3f4945]">
                        Display Name (optional)
                      </label>
                      <input
                        name="name"
                        placeholder="Keep existing if blank"
                        className="w-full rounded-xl border border-[#bfc9c4] px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#00affe]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-[#3f4945]">
                        Business Name (optional)
                      </label>
                      <input
                        name="business_name"
                        placeholder="e.g., Barak Travels"
                        className="w-full rounded-xl border border-[#bfc9c4] px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#00affe]"
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-[#3f4945]">
                      WhatsApp Number (optional)
                    </label>
                    <input
                      name="whatsapp_number"
                      placeholder="+91 9876543210"
                      className="w-full rounded-xl border border-[#bfc9c4] px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#00affe]"
                    />
                  </div>
                </>
              )}

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-5 py-2.5 rounded-xl bg-[#e6e8e9] text-[#00342b] font-semibold text-sm hover:bg-[#d8dbdc] transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addingOperator}
                  className="button-gradient text-white px-6 py-2.5 rounded-xl font-bold text-sm shadow-md hover:opacity-90 transition disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                  {addingOperator ? (
                    <>
                      <span className="material-symbols-outlined animate-spin text-[18px]">progress_activity</span>
                      Processing...
                    </>
                  ) : addMode === 'create' ? (
                    'Create Operator'
                  ) : (
                    'Promote to Operator'
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Operator Modal */}
      {editingOperator && (
        <div className="fixed inset-0 z-[100] bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full shadow-2xl border border-white/60 overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 bg-[#f8fafb] border-b border-[#bfc9c4]/30">
              <h3 className="text-lg font-bold text-[#00342b]">Edit Operator Details</h3>
              <button
                type="button"
                onClick={() => setEditingOperator(null)}
                className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-200/70 transition"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>
            <form action={handleEditSubmit} className="p-6 space-y-4">
              <input type="hidden" name="operator_id" value={editingOperator.id} />
              <div className="space-y-1">
                <label className="text-xs font-semibold text-[#3f4945]">Full Name *</label>
                <input
                  name="name"
                  required
                  defaultValue={editingOperator.name}
                  className="w-full rounded-xl border border-[#bfc9c4] px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#00affe]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-[#3f4945]">Business Name</label>
                <input
                  name="business_name"
                  defaultValue={editingOperator.business_name}
                  className="w-full rounded-xl border border-[#bfc9c4] px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#00affe]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-[#3f4945]">Phone Number</label>
                <input
                  name="phone_number"
                  defaultValue={editingOperator.phone_number || ''}
                  className="w-full rounded-xl border border-[#bfc9c4] px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#00affe]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-[#3f4945]">WhatsApp Number</label>
                <input
                  name="whatsapp_number"
                  defaultValue={editingOperator.whatsapp_number || ''}
                  className="w-full rounded-xl border border-[#bfc9c4] px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#00affe]"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingOperator(null)}
                  className="px-5 py-2.5 rounded-xl bg-[#e6e8e9] text-[#00342b] font-semibold text-sm hover:bg-[#d8dbdc] transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="button-gradient text-white px-6 py-2.5 rounded-xl font-bold text-sm shadow-md hover:opacity-90 transition disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                  {savingEdit ? (
                    <>
                      <span className="material-symbols-outlined animate-spin text-[18px]">progress_activity</span>
                      Processing...
                    </>
                  ) : (
                    'Save Changes'
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {(savingControls || addingOperator || savingEdit || statusActionId !== null) && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-[120] bg-[#00342b] text-white px-4 py-2.5 rounded-full shadow-2xl border border-[#00affe]/40 flex items-center gap-2 text-xs font-bold"
        >
          <span className="material-symbols-outlined animate-spin text-[18px] text-[#00affe]">
            progress_activity
          </span>
          <span>Processing request...</span>
        </div>
      )}
    </div>
  )
}
