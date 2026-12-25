'use client'

import { useState, useEffect, useRef, useMemo, useCallback, useId } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { createClient } from '@/utils/supabase/client'

export type NotificationSeverity = 'info' | 'warning' | 'critical' | 'success'
export type NotificationTargetRole = 'all' | 'customer' | 'operator' | 'driver'

export interface ServerNotificationItem {
  id: string
  title: string
  message: string
  severity: NotificationSeverity
  target_role: NotificationTargetRole
  recipient_user_id?: string | null
  link_url: string | null
  created_at: string
  expires_at: string | null
}

const READ_IDS_STORAGE_KEY = 'ps_notif_read_ids_v1'
const POPUP_PREF_STORAGE_KEY = 'ps_notif_popups_pref_v1'
const MAX_STORED_READ_IDS = 100
const NOTIFICATION_RETENTION_MS = 7 * 24 * 60 * 60 * 1000
// Deduplicate pop-ups across the desktop and mobile NotificationBell instances mounted simultaneously in Navbar
const poppedUpNotificationIds = new Set<string>()

function sortNewestFirst(items: ServerNotificationItem[]): ServerNotificationItem[] {
  return [...items].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  )
}

const SEVERITY_META: Record<
  NotificationSeverity,
  { icon: string; badgeClass: string; iconWrapClass: string; label: string }
> = {
  info: {
    icon: 'campaign',
    badgeClass: 'bg-sky-100 text-sky-800',
    iconWrapClass: 'bg-sky-50 text-[#006493]',
    label: 'Info',
  },
  warning: {
    icon: 'warning',
    badgeClass: 'bg-amber-100 text-amber-900',
    iconWrapClass: 'bg-amber-50 text-amber-700',
    label: 'Warning',
  },
  critical: {
    icon: 'report',
    badgeClass: 'bg-red-100 text-red-800',
    iconWrapClass: 'bg-red-50 text-red-600',
    label: 'Alert',
  },
  success: {
    icon: 'check_circle',
    badgeClass: 'bg-emerald-100 text-emerald-800',
    iconWrapClass: 'bg-emerald-50 text-[#004d40]',
    label: 'Update',
  },
}

function isSafeInternalLink(url: string | null | undefined): url is string {
  return Boolean(url && url.startsWith('/') && !url.startsWith('//'))
}

function formatRelativeTime(iso: string): string {
  const dt = new Date(iso)
  if (isNaN(dt.getTime())) return ''
  const diffSec = Math.floor((Date.now() - dt.getTime()) / 1000)
  if (diffSec < 45) return 'Just now'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  const diffDay = Math.floor(diffHr / 24)
  if (diffDay < 7) return `${diffDay}d ago`
  return dt.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Kolkata',
  })
}

function loadReadIds(): string[] {
  try {
    const raw = localStorage.getItem(READ_IDS_STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

function saveReadIds(ids: string[]) {
  try {
    localStorage.setItem(READ_IDS_STORAGE_KEY, JSON.stringify(ids.slice(-MAX_STORED_READ_IDS)))
  } catch {
    // Ignore storage quota errors
  }
}

function matchesAudience(
  item: Pick<ServerNotificationItem, 'target_role' | 'recipient_user_id'>,
  userRole: string | null,
  userId: string | null
): boolean {
  if (item.recipient_user_id) {
    return Boolean(userId && item.recipient_user_id === userId)
  }
  if (item.target_role === 'all') return true
  if (userRole === 'server') return true
  return Boolean(userRole && item.target_role === userRole)
}

export default function NotificationBell({
  role,
  userId = null,
}: {
  role: string | null
  userId?: string | null
}) {
  const router = useRouter()
  const instanceId = useId()
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [open, setOpen] = useState(false)
  const [notifications, setNotifications] = useState<ServerNotificationItem[]>([])
  const [readIds, setReadIds] = useState<string[]>([])
  const [loading, setLoading] = useState(true)

  // Notification pop-up permission state ('unsupported' | 'default' | 'granted' | 'denied')
  const [browserPermission, setBrowserPermission] = useState<
    'unsupported' | 'default' | 'granted' | 'denied'
  >('default')
  // User preference: 'allowed' | 'dismissed' | 'unset'
  const [popupPref, setPopupPref] = useState<'allowed' | 'dismissed' | 'unset'>('unset')
  const [mounted, setMounted] = useState(false)

  // Keep latest permission/preference accessible inside Realtime callback
  const popupAllowedRef = useRef(false)
  const browserPermRef = useRef<'unsupported' | 'default' | 'granted' | 'denied'>('default')

  useEffect(() => {
    let active = true
    queueMicrotask(() => {
      if (!active) return
      setMounted(true)
      setReadIds(loadReadIds())

      const perm: 'unsupported' | 'default' | 'granted' | 'denied' =
        typeof window !== 'undefined' && 'Notification' in window
          ? window.Notification.permission
          : 'unsupported'
      setBrowserPermission(perm)
      browserPermRef.current = perm

      let storedPref: 'allowed' | 'dismissed' | 'unset' = 'unset'
      try {
        const val = localStorage.getItem(POPUP_PREF_STORAGE_KEY)
        if (val === 'allowed' || val === 'dismissed') storedPref = val
      } catch {
        // ignore
      }

      if (perm === 'granted' && storedPref === 'unset') {
        storedPref = 'allowed'
      }
      setPopupPref(storedPref)
      popupAllowedRef.current = storedPref === 'allowed' || perm === 'granted'
    })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    popupAllowedRef.current = popupPref === 'allowed' || browserPermission === 'granted'
    browserPermRef.current = browserPermission
  }, [popupPref, browserPermission])

  const triggerPopupNotification = useCallback(
    (item: ServerNotificationItem) => {
      if (!popupAllowedRef.current) return
      if (poppedUpNotificationIds.has(item.id)) return
      poppedUpNotificationIds.add(item.id)

      const toastAction = isSafeInternalLink(item.link_url)
        ? {
            label: 'View',
            onClick: () => router.push(item.link_url!),
          }
        : undefined

      const opts = {
        description: item.message,
        duration: 7000,
        action: toastAction,
      }

      if (item.severity === 'critical') toast.error(item.title, opts)
      else if (item.severity === 'warning') toast.warning(item.title, opts)
      else if (item.severity === 'success') toast.success(item.title, opts)
      else toast.info(item.title, opts)

      // Native browser pop-up if granted (shows even when tab is in background)
      if (
        typeof window !== 'undefined' &&
        'Notification' in window &&
        browserPermRef.current === 'granted'
      ) {
        try {
          const nativeNotif = new window.Notification(item.title, {
            body: item.message,
            icon: '/images/logo.jpeg',
            tag: item.id,
          })
          nativeNotif.onclick = () => {
            window.focus()
            if (isSafeInternalLink(item.link_url)) {
              router.push(item.link_url)
            }
            nativeNotif.close()
          }
        } catch {
          // Ignore browsers that restrict direct Notification construction
        }
      }
    },
    [router]
  )

  useEffect(() => {
    let active = true
    const supabase = createClient()

    const fetchInitial = async () => {
      const nowMs = Date.now()
      const nowIso = new Date(nowMs).toISOString()
      const cutoffIso = new Date(nowMs - NOTIFICATION_RETENTION_MS).toISOString()
      const { data, error } = await supabase
        .from('server_notifications')
        .select('id, title, message, severity, target_role, recipient_user_id, link_url, created_at, expires_at')
        .eq('is_active', true)
        .gte('created_at', cutoffIso)
        .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
        .order('created_at', { ascending: false })
        .limit(30)

      if (!active) return
      if (!error && Array.isArray(data)) {
        setNotifications(
          sortNewestFirst(
            (data as ServerNotificationItem[]).filter((n) => matchesAudience(n, role, userId))
          )
        )
      }
      setLoading(false)
    }

    fetchInitial()

    const channelName = `server-notifications-live-${instanceId}-${Math.random().toString(36).slice(2, 8)}`
    const channel = supabase
      .channel(channelName)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'server_notifications' },
        (payload) => {
          const incoming = payload.new as ServerNotificationItem | undefined
          if (!incoming?.id) return
          if (!matchesAudience(incoming, role, userId)) return
          const nowMs = Date.now()
          if (new Date(incoming.created_at).getTime() < nowMs - NOTIFICATION_RETENTION_MS) return
          if (incoming.expires_at && new Date(incoming.expires_at).getTime() <= nowMs) return

          setNotifications((prev) => {
            if (prev.some((n) => n.id === incoming.id)) return prev
            return sortNewestFirst([incoming, ...prev]).slice(0, 30)
          })
          triggerPopupNotification(incoming)
        }
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'server_notifications' },
        (payload) => {
          const deletedId = (payload.old as { id?: string } | undefined)?.id
          if (!deletedId) return
          setNotifications((prev) => prev.filter((n) => n.id !== deletedId))
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'server_notifications' },
        (payload) => {
          const updated = payload.new as (ServerNotificationItem & { is_active?: boolean }) | undefined
          if (!updated?.id) return
          if (!updated.is_active || !matchesAudience(updated, role, userId)) {
            setNotifications((prev) => prev.filter((n) => n.id !== updated.id))
            return
          }
          setNotifications((prev) =>
            sortNewestFirst(prev.map((n) => (n.id === updated.id ? updated : n)))
          )
        }
      )
      .subscribe()

    return () => {
      active = false
      supabase.removeChannel(channel)
    }
  }, [role, userId, instanceId, triggerPopupNotification])

  // Close dropdown on outside click or Escape key
  useEffect(() => {
    if (!open) return
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKey)
    }
  }, [open])

  const readIdSet = useMemo(() => new Set(readIds), [readIds])
  const unreadCount = useMemo(
    () => notifications.filter((n) => !readIdSet.has(n.id)).length,
    [notifications, readIdSet]
  )

  const markAsRead = (id: string) => {
    setReadIds((prev) => {
      if (prev.includes(id)) return prev
      const next = [...prev, id]
      saveReadIds(next)
      return next
    })
  }

  const markAllRead = () => {
    const merged = Array.from(new Set([...readIds, ...notifications.map((n) => n.id)]))
    setReadIds(merged)
    saveReadIds(merged)
  }

  const handleAllowPopups = async () => {
    setPopupPref('allowed')
    popupAllowedRef.current = true
    try {
      localStorage.setItem(POPUP_PREF_STORAGE_KEY, 'allowed')
    } catch {
      // ignore
    }

    if (typeof window !== 'undefined' && 'Notification' in window) {
      if (window.Notification.permission === 'default') {
        try {
          const result = await window.Notification.requestPermission()
          setBrowserPermission(result)
          browserPermRef.current = result
          if (result === 'granted') {
            toast.success('Pop-up notifications enabled!', {
              description: 'New updates from Pather Saathi will pop up automatically.',
            })
            return
          }
        } catch {
          // Fall back to in-app pop-ups
        }
      }
    }

    toast.success('In-app pop-up alerts enabled!', {
      description: 'New updates will pop up on screen while you browse.',
    })
  }

  const handleDisablePopups = () => {
    setPopupPref('dismissed')
    popupAllowedRef.current = false
    try {
      localStorage.setItem(POPUP_PREF_STORAGE_KEY, 'dismissed')
    } catch {
      // ignore
    }
    toast.info('Pop-up alerts turned off. You can still view notifications here.')
  }

  const popupsActive = mounted && popupPref === 'allowed'

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'}
        aria-expanded={open}
        aria-haspopup="true"
        className={`relative w-10 h-10 rounded-full flex items-center justify-center transition-all cursor-pointer ${
          open
            ? 'bg-[#004d40] text-white shadow-md'
            : 'bg-[#f2f4f5] hover:bg-[#e2f1ec] text-[#00342b]'
        }`}
      >
        <span className="material-symbols-outlined text-[21px]">
          {unreadCount > 0 ? 'notifications_active' : 'notifications'}
        </span>
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-extrabold flex items-center justify-center shadow-sm ring-2 ring-white">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications panel"
          className="fixed sm:absolute right-3 sm:right-0 top-[76px] sm:top-12 w-[calc(100vw-24px)] sm:w-96 max-w-sm bg-white rounded-2xl shadow-2xl border border-[#bfc9c4]/40 overflow-hidden z-[70]"
        >
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 bg-[#f8fafb] border-b border-[#bfc9c4]/30">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[18px] text-[#004d40]">
                notifications
              </span>
              <h3 className="text-sm font-bold text-[#00342b]">Notifications</h3>
              {unreadCount > 0 && (
                <span className="text-[10px] font-bold bg-red-100 text-red-700 px-2 py-0.5 rounded-full">
                  {unreadCount} new
                </span>
              )}
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={markAllRead}
                className="text-[11px] font-bold text-[#006493] hover:underline cursor-pointer"
              >
                Mark all read
              </button>
            )}
          </div>

          {/* Permission / Pop-up Alert Bar */}
          {mounted && (
            <div className="px-4 py-2.5 bg-gradient-to-r from-[#004d40]/5 to-[#00affe]/10 border-b border-[#bfc9c4]/25">
              {popupsActive ? (
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="flex items-center gap-1.5 font-semibold text-[#004d40]">
                    <span className="material-symbols-outlined text-[15px] text-emerald-600">
                      check_circle
                    </span>
                    {browserPermission === 'granted'
                      ? 'Browser & in-app pop-ups ON'
                      : 'In-app pop-ups ON'}
                  </span>
                  <button
                    type="button"
                    onClick={handleDisablePopups}
                    className="font-bold text-[#707975] hover:text-red-600 transition cursor-pointer"
                  >
                    Mute
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold text-[#00342b] leading-tight">
                      Enable live pop-up alerts?
                    </p>
                    <p className="text-[10px] text-[#3f4945] leading-tight mt-0.5">
                      {browserPermission === 'denied'
                        ? 'Browser blocked — allow in-app pop-ups instead.'
                        : 'Get instant alerts from Pather Saathi.'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleAllowPopups}
                      className="px-2.5 py-1 rounded-lg bg-[#004d40] hover:bg-[#00382d] text-white text-[11px] font-bold shadow-xs transition cursor-pointer"
                    >
                      Allow
                    </button>
                    {popupPref !== 'dismissed' && (
                      <button
                        type="button"
                        onClick={handleDisablePopups}
                        className="px-2 py-1 rounded-lg text-[11px] font-semibold text-[#707975] hover:bg-white/70 transition cursor-pointer"
                      >
                        Later
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* List */}
          <div className="max-h-[340px] overflow-y-auto divide-y divide-[#bfc9c4]/20">
            {loading ? (
              <div className="py-10 text-center text-xs font-semibold text-[#707975]">
                Loading notifications...
              </div>
            ) : notifications.length === 0 ? (
              <div className="py-10 px-6 text-center space-y-1.5">
                <span className="material-symbols-outlined text-[36px] text-[#bfc9c4]">
                  notifications_off
                </span>
                <p className="text-sm font-bold text-[#00342b]">No notifications yet</p>
                <p className="text-xs text-[#707975]">
                  Official updates and alerts from Pather Saathi will appear here.
                </p>
              </div>
            ) : (
              notifications.map((n) => {
                const isUnread = !readIdSet.has(n.id)
                const meta = SEVERITY_META[n.severity] || SEVERITY_META.info
                const hasLink = isSafeInternalLink(n.link_url)

                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => {
                      markAsRead(n.id)
                      if (hasLink) {
                        setOpen(false)
                        router.push(n.link_url!)
                      }
                    }}
                    className={`w-full text-left px-4 py-3 flex items-start gap-3 transition cursor-pointer ${
                      isUnread
                        ? 'bg-[#f0f9f6]/80 hover:bg-[#e2f1ec]/80'
                        : 'bg-white hover:bg-[#f8fafb]'
                    }`}
                  >
                    <div
                      className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${meta.iconWrapClass}`}
                    >
                      <span className="material-symbols-outlined text-[18px]">{meta.icon}</span>
                    </div>
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs font-bold text-[#00342b] leading-snug">
                          {isUnread && (
                            <span className="inline-block w-1.5 h-1.5 rounded-full bg-[#00affe] mr-1.5 align-middle" />
                          )}
                          {n.title}
                        </p>
                        <span className="text-[10px] font-medium text-[#707975] shrink-0">
                          {formatRelativeTime(n.created_at)}
                        </span>
                      </div>
                      <p className="text-xs text-[#3f4945] leading-relaxed break-words">
                        {n.message}
                      </p>
                      <div className="flex items-center gap-2 pt-0.5">
                        <span
                          className={`text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-full ${meta.badgeClass}`}
                        >
                          {meta.label}
                        </span>
                        {hasLink && (
                          <span className="text-[10px] font-bold text-[#006493] inline-flex items-center gap-0.5">
                            Open
                            <span className="material-symbols-outlined text-[12px]">
                              arrow_forward
                            </span>
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                )
              })
            )}
          </div>
        </div>
      )}
    </div>
  )
}
