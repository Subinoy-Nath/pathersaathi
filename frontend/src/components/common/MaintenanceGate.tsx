'use client'

import React from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { PlatformSettings } from '@/lib/platformSettingsShared'
import { usePlatformSettings } from '@/hooks/usePlatformSettings'

const MAINTENANCE_ALLOWLIST_PREFIXES = [
  '/server',
  '/login',
  '/auth',
  '/forgot-password',
  '/reset-password',
]

interface MaintenanceGateProps {
  initialSettings: PlatformSettings
  userRole: string | null
  children: React.ReactNode
}

export default function MaintenanceGate({
  initialSettings,
  userRole,
  children,
}: MaintenanceGateProps) {
  const settings = usePlatformSettings(initialSettings)
  const pathname = usePathname() || '/'

  if (!settings.maintenance_mode) {
    return <>{children}</>
  }

  const isAllowlisted = MAINTENANCE_ALLOWLIST_PREFIXES.some((prefix) =>
    pathname.startsWith(prefix)
  )

  if (userRole === 'server' || isAllowlisted) {
    return (
      <>
        {userRole === 'server' && !pathname.startsWith('/server') && (
          <Link
            href="/server"
            className="fixed bottom-4 right-4 z-50 bg-red-600 hover:bg-red-700 text-white text-xs font-bold px-4 py-2.5 rounded-full shadow-xl flex items-center gap-2 transition"
          >
            <span className="material-symbols-outlined text-[16px]">engineering</span>
            <span>Maintenance Mode Active • Manage</span>
          </Link>
        )}
        {children}
      </>
    )
  }

  return (
    <main className="min-h-screen pt-20 bg-[#f8fafb] flex items-center justify-center px-4 py-12 relative overflow-hidden">
      <div className="absolute inset-0 primary-gradient opacity-10 pointer-events-none" />
      <div className="glass-card electric-glow max-w-lg w-full rounded-3xl border border-white/60 p-8 sm:p-10 text-center space-y-6 relative z-10 shadow-2xl">
        <div className="w-20 h-20 mx-auto rounded-full bg-gradient-to-br from-[#004d40]/15 to-[#00affe]/20 flex items-center justify-center border border-white/80 shadow-inner">
          <span className="material-symbols-outlined text-4xl text-[#004d40]">engineering</span>
        </div>

        <div className="space-y-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-100 text-amber-900 text-xs font-bold uppercase tracking-wider">
            <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
            Scheduled Maintenance
          </span>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#00342b]">
            {settings.maintenance_title}
          </h1>
          <p className="text-sm sm:text-base text-[#3f4945] leading-relaxed">
            {settings.maintenance_message}
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-[#f2f4f5] border border-[#bfc9c4]/30 text-xs text-[#3f4945] space-y-1">
          <p className="font-bold text-[#00342b]">Need urgent assistance?</p>
          <p>
            Call <span className="font-semibold">+91-6002089037</span> or email{' '}
            <span className="font-semibold">support@pathersaathi.in</span>
          </p>
        </div>

        <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="w-full sm:w-auto button-gradient text-white px-6 py-2.5 rounded-xl font-bold text-sm shadow-md hover:opacity-90 transition"
          >
            Check Again
          </button>
          <Link
            href="/login"
            className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-white border border-[#bfc9c4]/50 text-[#00342b] font-semibold text-sm hover:bg-gray-50 transition"
          >
            Server Admin Login
          </Link>
        </div>
      </div>
    </main>
  )
}
