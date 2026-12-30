'use client'

import { useState, useMemo } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import type { PlatformSettings, HeaderNoticeVariant } from '@/lib/platformSettingsShared'
import {
  addOperator,
  updateOperatorStatus,
  banOperator,
  resumeOperator,
  deleteOperator,
  updateOperatorDetails,
  updatePlatformControls,
  sendServerNotification,
  deleteServerNotification,
  createFaq,
  updateFaq,
  toggleFaqStatus,
  deleteFaq,
} from './actions'
import type {
  NotificationSeverity,
  NotificationTargetRole,
  ServerNotificationItem,
} from '@/components/common/NotificationBell'

export interface OperatorRecord {
  id: string
  name: string
  email: string | null
  phone_number: string | null
  whatsapp_number: string | null
  verification_status: 'unverified' | 'verified' | 'suspended'
  ban_reason?: string | null
  banned_at?: string | null
  business_name: string
  vehicle_count: number
  template_count: number
  schedule_count: number
  created_at: string
}

export interface FaqRecord {
  id: string
  question: string
  answer: string
  display_order: number
  is_active: boolean
  updated_at: string
}

interface ServerClientProps {
  serverAdminName: string
  initialSettings: PlatformSettings
  initialOperators: OperatorRecord[]
  initialNotifications: ServerNotificationItem[]
  initialFaqs: FaqRecord[]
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
  initialNotifications,
  initialFaqs,
}: ServerClientProps) {
  const router = useRouter()
  const [activeSection, setActiveSection] = useState<'controls' | 'operators' | 'notifications' | 'faqs'>('controls')

  // FAQ Management state
  const [newFaqQuestion, setNewFaqQuestion] = useState('')
  const [newFaqAnswer, setNewFaqAnswer] = useState('')
  const [newFaqOrder, setNewFaqOrder] = useState('')
  const [newFaqActive, setNewFaqActive] = useState(true)
  const [creatingFaq, setCreatingFaq] = useState(false)
  const [editingFaq, setEditingFaq] = useState<{
    id: string
    question: string
    answer: string
    display_order: string
    is_active: boolean
  } | null>(null)
  const [savingFaqId, setSavingFaqId] = useState<string | null>(null)
  const [busyFaqId, setBusyFaqId] = useState<string | null>(null)

  const handleCreateFaq = async (e: React.FormEvent) => {
    e.preventDefault()
    if (creatingFaq) return
    setCreatingFaq(true)
    try {
      const fd = new FormData()
      fd.set('question', newFaqQuestion.trim())
      fd.set('answer', newFaqAnswer.trim())
      fd.set('display_order', newFaqOrder.trim())
      fd.set('is_active', String(newFaqActive))
      const res = await createFaq(fd)
      if (!res.success) {
        toast.error(res.error || 'Failed to add FAQ.')
      } else {
        toast.success(res.message || 'FAQ added!')
        setNewFaqQuestion('')
        setNewFaqAnswer('')
        setNewFaqOrder('')
        setNewFaqActive(true)
        router.refresh()
      }
    } catch {
      toast.error('Unexpected error while adding FAQ.')
    } finally {
      setCreatingFaq(false)
    }
  }

  const handleSaveEditFaq = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingFaq || savingFaqId) return
    setSavingFaqId(editingFaq.id)
    try {
      const fd = new FormData()
      fd.set('id', editingFaq.id)
      fd.set('question', editingFaq.question.trim())
      fd.set('answer', editingFaq.answer.trim())
      fd.set('display_order', editingFaq.display_order.trim())
      fd.set('is_active', String(editingFaq.is_active))
      const res = await updateFaq(fd)
      if (!res.success) {
        toast.error(res.error || 'Failed to update FAQ.')
      } else {
        toast.success(res.message || 'FAQ updated!')
        setEditingFaq(null)
        router.refresh()
      }
    } catch {
      toast.error('Unexpected error while updating FAQ.')
    } finally {
      setSavingFaqId(null)
    }
  }

  const handleToggleFaq = async (faq: FaqRecord) => {
    if (busyFaqId) return
    setBusyFaqId(faq.id)
    try {
      const res = await toggleFaqStatus(faq.id, !faq.is_active)
      if (!res.success) {
        toast.error(res.error || 'Failed to update FAQ visibility.')
      } else {
        toast.success(res.message || 'FAQ visibility updated.')
        router.refresh()
      }
    } catch {
      toast.error('Unexpected error updating FAQ visibility.')
    } finally {
      setBusyFaqId(null)
    }
  }

  const handleDeleteFaq = async (faq: FaqRecord) => {
    if (busyFaqId) return
    if (!confirm(`Delete FAQ "${faq.question}"? This cannot be undone.`)) return
    setBusyFaqId(faq.id)
    try {
      const res = await deleteFaq(faq.id)
      if (!res.success) {
        toast.error(res.error || 'Failed to delete FAQ.')
      } else {
        toast.success(res.message || 'FAQ deleted.')
        if (editingFaq?.id === faq.id) setEditingFaq(null)
        router.refresh()
      }
    } catch {
      toast.error('Unexpected error deleting FAQ.')
    } finally {
      setBusyFaqId(null)
    }
  }

  // Push / Navbar Notifications state
  const [notifTitle, setNotifTitle] = useState('')
  const [notifMessage, setNotifMessage] = useState('')
  const [notifSeverity, setNotifSeverity] = useState<NotificationSeverity>('info')
  const [notifTargetRole, setNotifTargetRole] = useState<NotificationTargetRole>('all')
  const [notifLinkUrl, setNotifLinkUrl] = useState('')
  const [notifExpiryHours, setNotifExpiryHours] = useState('168')
  const [sendingNotif, setSendingNotif] = useState(false)
  const [deletingNotifId, setDeletingNotifId] = useState<string | null>(null)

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
  const [operatorToBan, setOperatorToBan] = useState<OperatorRecord | null>(null)
  const [banReasonInput, setBanReasonInput] = useState('')
  const [operatorToDelete, setOperatorToDelete] = useState<OperatorRecord | null>(null)
  const [deleteConfirmText, setDeleteConfirmText] = useState('')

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

  const handleResumeOperator = async (operatorId: string) => {
    setStatusActionId(operatorId)
    try {
      const res = await resumeOperator(operatorId)
      if (res.success) {
        toast.success(res.message || 'Operator resumed.')
        router.refresh()
      } else {
        toast.error(res.error || 'Failed to resume operator.')
      }
    } catch {
      toast.error('Unexpected error resuming operator.')
    } finally {
      setStatusActionId(null)
    }
  }

  const handleConfirmBanOperator = async () => {
    if (!operatorToBan) return
    setStatusActionId(operatorToBan.id)
    try {
      const res = await banOperator(operatorToBan.id, banReasonInput.trim() || undefined)
      if (res.success) {
        toast.success(res.message || 'Operator temporarily banned.')
        setOperatorToBan(null)
        setBanReasonInput('')
        router.refresh()
      } else {
        toast.error(res.error || 'Failed to ban operator.')
      }
    } catch {
      toast.error('Unexpected error banning operator.')
    } finally {
      setStatusActionId(null)
    }
  }

  const handleConfirmDeleteOperator = async () => {
    if (!operatorToDelete || deleteConfirmText.trim() !== 'DELETE') return
    setStatusActionId(operatorToDelete.id)
    try {
      const res = await deleteOperator(operatorToDelete.id)
      if (res.success) {
        toast.success(res.message || 'Operator deleted.')
        setOperatorToDelete(null)
        setDeleteConfirmText('')
        router.refresh()
      } else {
        toast.error(res.error || 'Failed to delete operator.')
      }
    } catch {
      toast.error('Unexpected error deleting operator.')
    } finally {
      setStatusActionId(null)
    }
  }

  const handleSendNotification = async (e: React.FormEvent) => {
    e.preventDefault()
    setSendingNotif(true)
    try {
      const hoursNum = notifExpiryHours ? parseInt(notifExpiryHours, 10) : null
      const res = await sendServerNotification({
        title: notifTitle,
        message: notifMessage,
        severity: notifSeverity,
        target_role: notifTargetRole,
        link_url: notifLinkUrl.trim() || undefined,
        expires_in_hours: hoursNum && !isNaN(hoursNum) ? hoursNum : null,
      })
      if (res.success) {
        toast.success(res.message || 'Notification sent!')
        setNotifTitle('')
        setNotifMessage('')
        setNotifLinkUrl('')
        router.refresh()
      } else {
        toast.error(res.error || 'Could not send notification.')
      }
    } catch {
      toast.error('Unexpected error sending notification.')
    } finally {
      setSendingNotif(false)
    }
  }

  const handleDeleteNotification = async (id: string) => {
    setDeletingNotifId(id)
    try {
      const res = await deleteServerNotification(id)
      if (res.success) {
        toast.success(res.message || 'Notification deleted.')
        router.refresh()
      } else {
        toast.error(res.error || 'Could not delete notification.')
      }
    } catch {
      toast.error('Unexpected error deleting notification.')
    } finally {
      setDeletingNotifId(null)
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

            <button
              type="button"
              onClick={() => setActiveSection('notifications')}
              className={`flex items-center gap-3 px-4 py-3 rounded-lg transition-all ease-in-out text-left ${
                activeSection === 'notifications'
                  ? 'bg-[#00affe] text-[#003f5f] font-bold'
                  : 'text-[#3f4945] hover:bg-[#e6e8e9] hover:translate-x-1 duration-300'
              }`}
            >
              <span className="material-symbols-outlined">notifications_active</span>
              <span className="text-sm">Notifications ({initialNotifications.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveSection('faqs')}
              className={`flex items-center gap-3 px-4 py-3 rounded-lg transition-all ease-in-out text-left ${
                activeSection === 'faqs'
                  ? 'bg-[#00affe] text-[#003f5f] font-bold'
                  : 'text-[#3f4945] hover:bg-[#e6e8e9] hover:translate-x-1 duration-300'
              }`}
            >
              <span className="material-symbols-outlined">quiz</span>
              <span className="text-sm">FAQs ({initialFaqs.length})</span>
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
            <button
              type="button"
              onClick={() => setActiveSection('notifications')}
              className={`flex-1 py-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition ${
                activeSection === 'notifications'
                  ? 'bg-[#00affe] text-[#003f5f]'
                  : 'text-[#3f4945]'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">notifications_active</span>
              Alerts ({initialNotifications.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('faqs')}
              className={`flex-1 py-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition ${
                activeSection === 'faqs'
                  ? 'bg-[#00affe] text-[#003f5f]'
                  : 'text-[#3f4945]'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">quiz</span>
              FAQs ({initialFaqs.length})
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
          ) : activeSection === 'notifications' ? (
            /* SERVER NOTIFICATIONS PANEL */
            <section className="space-y-6">
              <div>
                <h2 className="text-xl font-bold text-[#00342b]">Push Navbar Notifications</h2>
                <p className="text-sm text-[#3f4945]">
                  Send live notifications to the navbar bell icon. Users who allow pop-up alerts receive an instant on-screen &amp; browser notification.
                </p>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                <form
                  onSubmit={handleSendNotification}
                  className="glass-card rounded-2xl border border-white/40 p-6 shadow-xl shadow-[#00342b]/5 space-y-4"
                >
                  <h3 className="text-lg font-bold text-[#00342b] flex items-center gap-2">
                    <span className="material-symbols-outlined text-[#006493]">send</span>
                    Compose Notification
                  </h3>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-[#3f4945]">Title *</label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={100}
                      value={notifTitle}
                      onChange={(e) => setNotifTitle(e.target.value)}
                      placeholder="e.g., New Silchar ↔ Sribhumi Express Bus!"
                      className="w-full rounded-xl border border-[#bfc9c4] bg-white px-3.5 py-2.5 text-sm text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-[#3f4945]">Message *</label>
                    <textarea
                      required
                      minLength={2}
                      maxLength={500}
                      rows={3}
                      value={notifMessage}
                      onChange={(e) => setNotifMessage(e.target.value)}
                      placeholder="Write the full notification message users will see..."
                      className="w-full rounded-xl border border-[#bfc9c4] bg-white px-3.5 py-2.5 text-sm text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-[#3f4945]">Type</label>
                      <select
                        value={notifSeverity}
                        onChange={(e) => setNotifSeverity(e.target.value as NotificationSeverity)}
                        className="w-full rounded-xl border border-[#bfc9c4] bg-white px-3 py-2.5 text-sm font-medium text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
                      >
                        <option value="info">Info (Blue)</option>
                        <option value="success">Update (Green)</option>
                        <option value="warning">Warning (Amber)</option>
                        <option value="critical">Alert (Red)</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-[#3f4945]">Audience</label>
                      <select
                        value={notifTargetRole}
                        onChange={(e) => setNotifTargetRole(e.target.value as NotificationTargetRole)}
                        className="w-full rounded-xl border border-[#bfc9c4] bg-white px-3 py-2.5 text-sm font-medium text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
                      >
                        <option value="all">Everyone (Public + All Roles)</option>
                        <option value="customer">Customers Only</option>
                        <option value="operator">Operators Only</option>
                        <option value="driver">Drivers Only</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-[#3f4945]">
                        Optional Link (internal)
                      </label>
                      <input
                        type="text"
                        value={notifLinkUrl}
                        onChange={(e) => setNotifLinkUrl(e.target.value)}
                        placeholder="/bookings or /operator"
                        className="w-full rounded-xl border border-[#bfc9c4] bg-white px-3.5 py-2.5 text-sm text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-[#3f4945]">
                        Auto-expire
                      </label>
                      <select
                        value={notifExpiryHours}
                        onChange={(e) => setNotifExpiryHours(e.target.value)}
                        className="w-full rounded-xl border border-[#bfc9c4] bg-white px-3 py-2.5 text-sm font-medium text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
                      >
                        <option value="6">After 6 hours</option>
                        <option value="24">After 24 hours</option>
                        <option value="72">After 3 days</option>
                        <option value="168">After 7 days (max)</option>
                      </select>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={sendingNotif}
                    className="w-full button-gradient text-white px-6 py-3 rounded-xl font-bold text-sm shadow-md hover:opacity-90 transition disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                  >
                    <span className={`material-symbols-outlined text-[18px] ${sendingNotif ? 'animate-spin' : ''}`}>
                      {sendingNotif ? 'progress_activity' : 'notifications_active'}
                    </span>
                    {sendingNotif ? 'Sending...' : 'Send Live Notification'}
                  </button>
                </form>

                <div className="glass-card rounded-2xl border border-white/40 p-6 shadow-xl shadow-[#00342b]/5 space-y-4">
                  <h3 className="text-lg font-bold text-[#00342b]">
                    Sent Notifications ({initialNotifications.length})
                  </h3>

                  {initialNotifications.length === 0 ? (
                    <div className="py-12 text-center text-sm text-[#707975]">
                      No notifications have been sent yet.
                    </div>
                  ) : (
                    <div className="space-y-3 max-h-[480px] overflow-y-auto pr-1">
                      {initialNotifications.map((n) => {
                        const style = NOTICE_VARIANT_STYLES[n.severity] || NOTICE_VARIANT_STYLES.info
                        const isDeleting = deletingNotifId === n.id
                        return (
                          <div
                            key={n.id}
                            className="p-4 rounded-xl bg-white border border-[#bfc9c4]/30 flex items-start justify-between gap-3"
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${style.badgeClass}`}>
                                  {n.severity}
                                </span>
                                <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-[#f2f4f5] text-[#3f4945]">
                                  {n.target_role === 'all' ? 'Everyone' : n.target_role}
                                </span>
                              </div>
                              <p className="text-sm font-bold text-[#00342b]">{n.title}</p>
                              <p className="text-xs text-[#3f4945] leading-relaxed break-words">{n.message}</p>
                              {n.link_url && (
                                <p className="text-[11px] font-mono text-[#006493]">Link: {n.link_url}</p>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => handleDeleteNotification(n.id)}
                              className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 transition shrink-0 disabled:opacity-50"
                              title="Delete notification"
                            >
                              <span className={`material-symbols-outlined text-[18px] ${isDeleting ? 'animate-spin' : ''}`}>
                                {isDeleting ? 'progress_activity' : 'delete'}
                              </span>
                            </button>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              </div>
            </section>
          ) : activeSection === 'faqs' ? (
            /* FAQ MANAGEMENT PANEL */
            <section className="space-y-6">
              <div>
                <h2 className="text-xl font-bold text-[#00342b]">Frequently Asked Questions</h2>
                <p className="text-sm text-[#3f4945]">
                  Add new FAQs, edit existing questions and answers, control display order, or hide/delete entries shown on the homepage.
                </p>
              </div>

              {/* Add New FAQ Card */}
              <form
                onSubmit={handleCreateFaq}
                className="bg-white rounded-2xl border border-[#bfc9c4]/40 shadow-sm p-5 sm:p-6 space-y-4"
              >
                <div className="flex items-center gap-2 text-sm font-bold text-[#00342b]">
                  <span className="material-symbols-outlined text-[20px] text-[#006493]">add_circle</span>
                  Add New FAQ
                </div>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <div className="md:col-span-3 space-y-1.5">
                    <label htmlFor="new-faq-question" className="text-xs font-bold uppercase tracking-wider text-[#3f4945]">
                      Question *
                    </label>
                    <input
                      id="new-faq-question"
                      type="text"
                      required
                      minLength={3}
                      maxLength={300}
                      value={newFaqQuestion}
                      onChange={(e) => setNewFaqQuestion(e.target.value)}
                      placeholder="e.g., How do I track my bus live?"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#bfc9c4] bg-[#f8fafb] text-sm font-semibold text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="new-faq-order" className="text-xs font-bold uppercase tracking-wider text-[#3f4945]">
                      Order <span className="font-normal normal-case text-[#707975]">(Optional)</span>
                    </label>
                    <input
                      id="new-faq-order"
                      type="number"
                      min={0}
                      max={9999}
                      value={newFaqOrder}
                      onChange={(e) => setNewFaqOrder(e.target.value)}
                      placeholder="Auto"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#bfc9c4] bg-[#f8fafb] text-sm font-semibold text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="new-faq-answer" className="text-xs font-bold uppercase tracking-wider text-[#3f4945]">
                    Answer *
                  </label>
                  <textarea
                    id="new-faq-answer"
                    required
                    minLength={3}
                    maxLength={2000}
                    rows={3}
                    value={newFaqAnswer}
                    onChange={(e) => setNewFaqAnswer(e.target.value)}
                    placeholder="Write a clear, helpful answer for passengers..."
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#bfc9c4] bg-[#f8fafb] text-sm text-[#191c1d] outline-none focus:ring-2 focus:ring-[#00affe]"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#bfc9c4]/20">
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-[#00342b] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newFaqActive}
                      onChange={(e) => setNewFaqActive(e.target.checked)}
                      className="w-4 h-4 accent-[#004d40] rounded"
                    />
                    Visible on homepage immediately
                  </label>

                  <button
                    type="submit"
                    disabled={creatingFaq}
                    className="bg-[#00342b] hover:bg-[#065043] text-white px-5 py-2.5 rounded-xl text-xs font-bold shadow-sm transition disabled:opacity-60 flex items-center gap-2"
                  >
                    <span className={`material-symbols-outlined text-[16px] ${creatingFaq ? 'animate-spin' : ''}`}>
                      {creatingFaq ? 'progress_activity' : 'add'}
                    </span>
                    {creatingFaq ? 'Adding...' : 'Add FAQ'}
                  </button>
                </div>
              </form>

              {/* Existing FAQs List */}
              <div className="space-y-3">
                {initialFaqs.length === 0 ? (
                  <div className="bg-white rounded-2xl border border-dashed border-[#bfc9c4] p-10 text-center text-sm text-[#707975]">
                    No FAQs yet. Add your first question above.
                  </div>
                ) : (
                  initialFaqs.map((faq) => {
                    const isEditing = editingFaq?.id === faq.id
                    const isBusy = busyFaqId === faq.id || savingFaqId === faq.id
                    return (
                      <div
                        key={faq.id}
                        className="bg-white rounded-2xl border border-[#bfc9c4]/40 shadow-sm p-5 space-y-3"
                      >
                        {isEditing && editingFaq ? (
                          <form onSubmit={handleSaveEditFaq} className="space-y-4">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-bold uppercase tracking-wider text-[#006493] bg-[#e6f5ff] border border-[#00affe]/30 px-2.5 py-0.5 rounded-full">
                                Editing FAQ
                              </span>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setEditingFaq(null)}
                                className="text-xs font-bold text-[#707975] hover:text-[#191c1d]"
                              >
                                Cancel
                              </button>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                              <div className="md:col-span-3 space-y-1">
                                <label className="text-[11px] font-bold uppercase tracking-wider text-[#3f4945]">
                                  Question *
                                </label>
                                <input
                                  type="text"
                                  required
                                  minLength={3}
                                  maxLength={300}
                                  value={editingFaq.question}
                                  onChange={(e) =>
                                    setEditingFaq((prev) =>
                                      prev ? { ...prev, question: e.target.value } : null
                                    )
                                  }
                                  className="w-full px-3.5 py-2 rounded-xl border border-[#bfc9c4] bg-[#f8fafb] text-sm font-semibold text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
                                />
                              </div>
                              <div className="space-y-1">
                                <label className="text-[11px] font-bold uppercase tracking-wider text-[#3f4945]">
                                  Order
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  max={9999}
                                  value={editingFaq.display_order}
                                  onChange={(e) =>
                                    setEditingFaq((prev) =>
                                      prev ? { ...prev, display_order: e.target.value } : null
                                    )
                                  }
                                  className="w-full px-3.5 py-2 rounded-xl border border-[#bfc9c4] bg-[#f8fafb] text-sm font-semibold text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
                                />
                              </div>
                            </div>

                            <div className="space-y-1">
                              <label className="text-[11px] font-bold uppercase tracking-wider text-[#3f4945]">
                                Answer *
                              </label>
                              <textarea
                                required
                                minLength={3}
                                maxLength={2000}
                                rows={3}
                                value={editingFaq.answer}
                                onChange={(e) =>
                                  setEditingFaq((prev) =>
                                    prev ? { ...prev, answer: e.target.value } : null
                                  )
                                }
                                className="w-full px-3.5 py-2 rounded-xl border border-[#bfc9c4] bg-[#f8fafb] text-sm text-[#191c1d] outline-none focus:ring-2 focus:ring-[#00affe]"
                              />
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#bfc9c4]/20">
                              <label className="inline-flex items-center gap-2 text-xs font-bold text-[#00342b] cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={editingFaq.is_active}
                                  onChange={(e) =>
                                    setEditingFaq((prev) =>
                                      prev ? { ...prev, is_active: e.target.checked } : null
                                    )
                                  }
                                  className="w-4 h-4 accent-[#004d40] rounded"
                                />
                                Visible on homepage
                              </label>

                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => setEditingFaq(null)}
                                  className="px-4 py-2 rounded-xl border border-[#bfc9c4]/60 text-xs font-bold text-[#3f4945] hover:bg-gray-50 disabled:opacity-50"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="submit"
                                  disabled={isBusy}
                                  className="px-5 py-2 rounded-xl bg-[#00342b] hover:bg-[#065043] text-white text-xs font-bold shadow-sm transition disabled:opacity-60 flex items-center gap-1.5"
                                >
                                  <span className={`material-symbols-outlined text-[16px] ${savingFaqId === faq.id ? 'animate-spin' : ''}`}>
                                    {savingFaqId === faq.id ? 'progress_activity' : 'save'}
                                  </span>
                                  {savingFaqId === faq.id ? 'Saving...' : 'Save Changes'}
                                </button>
                              </div>
                            </div>
                          </form>
                        ) : (
                          <>
                            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                              <div className="space-y-1.5 min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-[10px] font-bold font-mono bg-[#f2f4f5] text-[#3f4945] px-2 py-0.5 rounded-full">
                                    #{faq.display_order}
                                  </span>
                                  <span
                                    className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                                      faq.is_active
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : 'bg-gray-200 text-gray-700'
                                    }`}
                                  >
                                    {faq.is_active ? 'Visible' : 'Hidden'}
                                  </span>
                                </div>
                                <h3 className="text-base font-bold text-[#00342b]">{faq.question}</h3>
                                <p className="text-sm text-[#3f4945] leading-relaxed whitespace-pre-line">
                                  {faq.answer}
                                </p>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    setEditingFaq({
                                      id: faq.id,
                                      question: faq.question,
                                      answer: faq.answer,
                                      display_order: String(faq.display_order),
                                      is_active: faq.is_active,
                                    })
                                  }
                                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-[#e6f5ff] text-[#006493] hover:bg-[#d1ecff] border border-[#00affe]/30 transition flex items-center gap-1 disabled:opacity-50"
                                >
                                  <span className="material-symbols-outlined text-[15px]">edit</span>
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleToggleFaq(faq)}
                                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-gray-100 text-[#3f4945] hover:bg-gray-200 border border-gray-300 transition flex items-center gap-1 disabled:opacity-50"
                                >
                                  <span className="material-symbols-outlined text-[15px]">
                                    {faq.is_active ? 'visibility_off' : 'visibility'}
                                  </span>
                                  {faq.is_active ? 'Hide' : 'Show'}
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleDeleteFaq(faq)}
                                  className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 border border-red-200 transition disabled:opacity-50"
                                  aria-label={`Delete FAQ ${faq.question}`}
                                  title="Delete FAQ"
                                >
                                  <span className="material-symbols-outlined text-[16px]">delete</span>
                                </button>
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    )
                  })
                )}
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
                    <option value="suspended">Banned / Suspended</option>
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
                                <div className="flex flex-col items-start md:items-center gap-1">
                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#f2f4f5] text-[#00342b] text-xs font-bold">
                                    {op.vehicle_count} Bus{op.vehicle_count === 1 ? '' : 'es'}
                                  </span>
                                  <span className="text-[11px] text-[#707975]">
                                    {op.schedule_count} run{op.schedule_count === 1 ? '' : 's'} · {op.template_count} template{op.template_count === 1 ? '' : 's'}
                                  </span>
                                </div>
                              </td>
                              <td className="px-0 md:px-6 py-2 md:py-4 block md:table-cell">
                                <div className="flex flex-col items-start gap-1">
                                  <span
                                    className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider ${
                                      op.verification_status === 'verified'
                                        ? 'bg-green-100 text-green-700'
                                        : op.verification_status === 'suspended'
                                        ? 'bg-red-100 text-red-700'
                                        : 'bg-yellow-100 text-yellow-800'
                                    }`}
                                  >
                                    {op.verification_status === 'suspended' ? 'Banned / Suspended' : op.verification_status}
                                  </span>
                                  {op.verification_status === 'suspended' && op.ban_reason && (
                                    <span className="text-[11px] text-red-700 max-w-[180px] truncate" title={op.ban_reason}>
                                      {op.ban_reason}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="px-0 md:px-6 py-2 md:py-4 block md:table-cell">
                                <div className="flex flex-wrap items-center gap-2">
                                  {op.verification_status === 'unverified' && (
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
                                  {op.verification_status === 'suspended' && (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => handleResumeOperator(op.id)}
                                      className="px-3 py-1.5 rounded-lg bg-green-600 text-white text-xs font-bold hover:bg-green-700 transition disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-1"
                                    >
                                      <span className={`material-symbols-outlined text-[14px] ${isBusy ? 'animate-spin' : ''}`}>
                                        {isBusy ? 'progress_activity' : 'play_arrow'}
                                      </span>
                                      {isBusy ? 'Processing...' : 'Resume'}
                                    </button>
                                  )}
                                  {op.verification_status !== 'suspended' && (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => {
                                        setBanReasonInput('')
                                        setOperatorToBan(op)
                                      }}
                                      className="px-3 py-1.5 rounded-lg bg-amber-100 text-amber-900 border border-amber-300 text-xs font-bold hover:bg-amber-200 transition disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-1"
                                    >
                                      <span className="material-symbols-outlined text-[14px]">block</span>
                                      Ban
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setEditingOperator(op)}
                                    className="px-3 py-1.5 rounded-lg bg-[#e6e8e9] text-[#00342b] text-xs font-bold hover:bg-[#d8dbdc] transition"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      setDeleteConfirmText('')
                                      setOperatorToDelete(op)
                                    }}
                                    className="px-3 py-1.5 rounded-lg bg-red-100 text-red-700 border border-red-200 text-xs font-bold hover:bg-red-200 transition disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-1"
                                  >
                                    <span className="material-symbols-outlined text-[14px]">delete_forever</span>
                                    Delete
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

      {/* Temporarily Ban Operator Modal */}
      {operatorToBan && (
        <div
          className="fixed inset-0 z-[100] bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-3xl max-w-md w-full shadow-2xl border border-amber-200 overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 bg-amber-50 border-b border-amber-200/70">
              <div className="flex items-center gap-2 text-amber-900">
                <span className="material-symbols-outlined">block</span>
                <h3 className="text-lg font-bold">Temporarily Ban Operator</h3>
              </div>
              <button
                type="button"
                onClick={() => setOperatorToBan(null)}
                disabled={statusActionId === operatorToBan.id}
                className="p-1.5 rounded-lg text-gray-500 hover:bg-amber-100 transition"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div className="p-3.5 rounded-xl bg-[#f8fafb] border border-[#bfc9c4]/30 text-sm">
                <p className="font-bold text-[#00342b]">{operatorToBan.name}</p>
                <p className="text-xs text-[#3f4945] mt-0.5">
                  {operatorToBan.email || operatorToBan.phone_number || 'Operator account'}
                </p>
                <p className="text-xs text-amber-800 font-semibold mt-2">
                  Will hide {operatorToBan.vehicle_count} bus(es) and pause {operatorToBan.schedule_count} schedule(s) &amp; {operatorToBan.template_count} template(s). You can resume them later.
                </p>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-[#3f4945]">
                  Reason (optional, shown to operator)
                </label>
                <textarea
                  rows={2}
                  value={banReasonInput}
                  onChange={(e) => setBanReasonInput(e.target.value)}
                  placeholder="e.g., Permit verification pending or policy violation..."
                  className="w-full rounded-xl border border-[#bfc9c4] px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-amber-400"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setOperatorToBan(null)}
                  disabled={statusActionId === operatorToBan.id}
                  className="px-5 py-2.5 rounded-xl bg-[#e6e8e9] text-[#00342b] font-semibold text-sm hover:bg-[#d8dbdc] transition"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={statusActionId === operatorToBan.id}
                  onClick={handleConfirmBanOperator}
                  className="px-6 py-2.5 rounded-xl bg-amber-600 text-white font-bold text-sm hover:bg-amber-700 transition disabled:opacity-60 flex items-center gap-2"
                >
                  <span className={`material-symbols-outlined text-[18px] ${statusActionId === operatorToBan.id ? 'animate-spin' : ''}`}>
                    {statusActionId === operatorToBan.id ? 'progress_activity' : 'block'}
                  </span>
                  {statusActionId === operatorToBan.id ? 'Banning...' : 'Confirm Ban'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Permanently Delete Operator Modal */}
      {operatorToDelete && (
        <div
          className="fixed inset-0 z-[100] bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-3xl max-w-md w-full shadow-2xl border border-red-200 overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 bg-red-50 border-b border-red-200/70">
              <div className="flex items-center gap-2 text-red-700">
                <span className="material-symbols-outlined">delete_forever</span>
                <h3 className="text-lg font-bold">Delete Operator Permanently</h3>
              </div>
              <button
                type="button"
                onClick={() => setOperatorToDelete(null)}
                disabled={statusActionId === operatorToDelete.id}
                className="p-1.5 rounded-lg text-gray-500 hover:bg-red-100 transition"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 space-y-1.5">
                <p className="font-bold text-sm text-red-800">{operatorToDelete.name}</p>
                <p>{operatorToDelete.email || operatorToDelete.phone_number}</p>
                <p className="pt-1 leading-relaxed">
                  This permanently removes <strong>{operatorToDelete.vehicle_count} bus(es)</strong>, <strong>{operatorToDelete.schedule_count} schedule(s)</strong>, <strong>{operatorToDelete.template_count} template(s)</strong>, custom routes, route stops, unused custom destinations, broadcasts, seat locks, GPS logs, bookings on their fleet, uploaded photos, and their login account. Exclusive drivers lose driver access.
                </p>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-[#3f4945]">
                  Type <span className="font-mono font-bold text-red-700">DELETE</span> to confirm
                </label>
                <input
                  type="text"
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder="DELETE"
                  className="w-full rounded-xl border border-red-300 px-3.5 py-2.5 text-sm font-mono outline-none focus:ring-2 focus:ring-red-400"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setOperatorToDelete(null)}
                  disabled={statusActionId === operatorToDelete.id}
                  className="px-5 py-2.5 rounded-xl bg-[#e6e8e9] text-[#00342b] font-semibold text-sm hover:bg-[#d8dbdc] transition"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={statusActionId === operatorToDelete.id || deleteConfirmText.trim() !== 'DELETE'}
                  onClick={handleConfirmDeleteOperator}
                  className="px-6 py-2.5 rounded-xl bg-red-600 text-white font-bold text-sm hover:bg-red-700 transition disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                >
                  <span className={`material-symbols-outlined text-[18px] ${statusActionId === operatorToDelete.id ? 'animate-spin' : ''}`}>
                    {statusActionId === operatorToDelete.id ? 'progress_activity' : 'delete_forever'}
                  </span>
                  {statusActionId === operatorToDelete.id ? 'Deleting...' : 'Delete Everything'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {(savingControls || addingOperator || savingEdit || statusActionId !== null || creatingFaq || savingFaqId !== null || busyFaqId !== null) && (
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
