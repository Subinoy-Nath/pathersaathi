'use client'

import React, { useEffect, useRef, useState } from 'react'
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

const SCROLL_PIXELS_PER_SECOND = 48

export default function HeaderNoticeBar({ initialSettings }: HeaderNoticeBarProps) {
  const settings = usePlatformSettings(initialSettings)
  const message = settings.header_notice_message?.trim() || ''

  const viewportRef = useRef<HTMLDivElement | null>(null)
  const measureRef = useRef<HTMLSpanElement | null>(null)

  const [isOverflowing, setIsOverflowing] = useState(false)
  const [durationSeconds, setDurationSeconds] = useState(22)

  useEffect(() => {
    if (!settings.header_notice_enabled || !message) {
      return
    }

    const measure = () => {
      const viewport = viewportRef.current
      const textEl = measureRef.current
      if (!viewport || !textEl) return

      const textWidth = textEl.scrollWidth
      const availableWidth = viewport.clientWidth
      const overflows = textWidth > availableWidth + 2

      setIsOverflowing(overflows)
      if (overflows) {
        // One full copy width + spacing gap (64px) at a calm, readable pace
        const computed = (textWidth + 64) / SCROLL_PIXELS_PER_SECOND
        setDurationSeconds(Math.min(Math.max(computed, 14), 50))
      }
    }

    const frame = requestAnimationFrame(measure)

    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined' && viewportRef.current) {
      observer = new ResizeObserver(measure)
      observer.observe(viewportRef.current)
    } else {
      window.addEventListener('resize', measure)
    }

    return () => {
      cancelAnimationFrame(frame)
      if (observer) observer.disconnect()
      else window.removeEventListener('resize', measure)
    }
  }, [message, settings.header_notice_enabled])

  if (!settings.header_notice_enabled || !message) {
    return null
  }

  const style = VARIANT_CLASSES[settings.header_notice_variant] || VARIANT_CLASSES.info

  return (
    <>
      <div
        role="status"
        aria-live="polite"
        className={`header-notice-viewport fixed top-20 left-0 right-0 z-40 h-9 px-4 border-b shadow-sm flex items-center justify-center gap-2 text-xs sm:text-sm font-semibold overflow-hidden ${style.bar}`}
      >
        <span className="material-symbols-outlined text-[16px] shrink-0">{style.icon}</span>

        <div
          ref={viewportRef}
          className={`relative min-w-0 overflow-hidden flex items-center ${
            isOverflowing ? 'flex-1' : 'max-w-full'
          }`}
        >
          {/* Hidden single-line span used only to detect true overflow width */}
          <span
            ref={measureRef}
            aria-hidden="true"
            className="absolute invisible pointer-events-none whitespace-nowrap"
          >
            {message}
          </span>

          {isOverflowing ? (
            <div
              className="header-notice-marquee"
              style={
                {
                  '--marquee-duration': `${durationSeconds}s`,
                } as React.CSSProperties
              }
            >
              <span className="whitespace-nowrap pr-16">{message}</span>
              <span className="whitespace-nowrap pr-16" aria-hidden="true">
                {message}
              </span>
            </div>
          ) : (
            <span className="whitespace-nowrap text-center">{message}</span>
          )}
        </div>
      </div>
      {/* Flow spacer matching the fixed 36px strip so page content shifts cleanly below */}
      <div className="h-9 w-full shrink-0" aria-hidden="true" />
    </>
  )
}
