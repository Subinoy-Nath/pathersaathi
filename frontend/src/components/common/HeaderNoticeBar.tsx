'use client'

import { PlatformSettings, HeaderNoticeVariant } from '@/lib/platformSettingsShared'
import { usePlatformSettings } from '@/hooks/usePlatformSettings'

const VARIANT_CLASSES: Record<HeaderNoticeVariant, { bar: string; icon: string }> = {
  info: {
    bar: 'bg-[#006493] text-white border-[#004d40]/20',
    icon: 'campaign',
  },
  warning: {
    bar: 'bg-amber-400 text-amber-950 border-amber-500/40',
    icon: 'warning',
  },
  critical: {
    bar: 'bg-red-600 text-white border-red-700/40',
    icon: 'report',
  },
  success: {
    bar: 'bg-[#004d40] text-white border-emerald-800/30',
    icon: 'check_circle',
  },
}

interface HeaderNoticeBarProps {
  initialSettings: PlatformSettings
}

export default function HeaderNoticeBar({ initialSettings }: HeaderNoticeBarProps) {
  const settings = usePlatformSettings(initialSettings)
  const message = settings.header_notice_message?.trim()

  if (!settings.header_notice_enabled || !message) {
    return null
  }

  const style = VARIANT_CLASSES[settings.header_notice_variant] || VARIANT_CLASSES.info

  return (
    <>
      <div
        role="status"
        aria-live="polite"
        className={`fixed top-20 left-0 right-0 z-40 h-9 px-4 border-b shadow-sm flex items-center justify-center gap-2 text-xs sm:text-sm font-semibold ${style.bar}`}
      >
        <span className="material-symbols-outlined text-[16px] shrink-0">{style.icon}</span>
        <span className="truncate text-center">{message}</span>
      </div>
      {/* Flow spacer matching the fixed 36px strip so page content shifts cleanly below */}
      <div className="h-9 w-full shrink-0" aria-hidden="true" />
    </>
  )
}
