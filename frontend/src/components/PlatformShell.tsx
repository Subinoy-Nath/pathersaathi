import React from 'react'
import { getCachedAuthSession } from '@/lib/authServer'
import { getPlatformSettings } from '@/lib/platformSettings'
import Navbar from './Navbar'
import HeaderNoticeBar from './common/HeaderNoticeBar'
import MaintenanceGate from './common/MaintenanceGate'
import { PlatformSettingsProvider } from './PlatformSettingsProvider'

export default async function PlatformShell({
  children,
}: {
  children: React.ReactNode
}) {
  const [{ user, role }, platformSettings] = await Promise.all([
    getCachedAuthSession(),
    getPlatformSettings(),
  ])

  return (
    <PlatformSettingsProvider initialSettings={platformSettings}>
      <Navbar user={user} role={role} />
      <HeaderNoticeBar initialSettings={platformSettings} />
      <div className="flex-1">
        <MaintenanceGate initialSettings={platformSettings} userRole={role}>
          {children}
        </MaintenanceGate>
      </div>
    </PlatformSettingsProvider>
  )
}
