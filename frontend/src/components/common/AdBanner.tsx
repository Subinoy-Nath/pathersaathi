'use client'

import { useEffect, useRef, useState } from 'react'

declare global {
  interface Window {
    adsbygoogle?: unknown[]
  }
}

const ADSENSE_CLIENT_PATTERN = /^ca-pub-\d{10,20}$/
const ADSENSE_SLOT_PATTERN = /^\d{6,20}$/

interface AdBannerProps {
  slotId?: string
  className?: string
}

type AdStatus = 'loading' | 'filled' | 'hidden'

export default function AdBanner({ slotId, className = '' }: AdBannerProps) {
  const clientId = (process.env.NEXT_PUBLIC_ADSENSE_CLIENT_ID || '').trim()
  const resolvedSlotId = (slotId || process.env.NEXT_PUBLIC_ADSENSE_HOME_SLOT_ID || '').trim()

  const isConfigured =
    ADSENSE_CLIENT_PATTERN.test(clientId) && ADSENSE_SLOT_PATTERN.test(resolvedSlotId)

  const [status, setStatus] = useState<AdStatus>(isConfigured ? 'loading' : 'hidden')
  const insRef = useRef<HTMLModElement | null>(null)
  const pushedRef = useRef(false)

  useEffect(() => {
    if (!isConfigured) return

    const el = insRef.current
    if (!el) return

    const syncStatus = () => {
      const adStatus = el.getAttribute('data-ad-status')
      if (adStatus === 'filled') {
        setStatus('filled')
      } else if (adStatus === 'unfilled') {
        setStatus('hidden')
      }
    }

    const observer = new MutationObserver(syncStatus)
    observer.observe(el, { attributes: true, attributeFilter: ['data-ad-status'] })

    if (!pushedRef.current) {
      pushedRef.current = true
      try {
        window.adsbygoogle = window.adsbygoogle || []
        window.adsbygoogle.push({})
      } catch {
        setTimeout(() => setStatus('hidden'), 0)
      }
    }

    // Hide completely if AdSense does not return an ad (blocked or no inventory)
    const fallbackTimer = setTimeout(() => {
      if (el.getAttribute('data-ad-status') !== 'filled') {
        setStatus('hidden')
      }
    }, 5000)

    return () => {
      observer.disconnect()
      clearTimeout(fallbackTimer)
    }
  }, [isConfigured])

  if (!isConfigured || status === 'hidden') {
    return null
  }

  const isFilled = status === 'filled'

  return (
    <section
      aria-label="Advertisement"
      data-testid="home-ad-banner"
      className={
        isFilled
          ? `w-full bg-white/80 border-y border-[#bfc9c4]/30 py-2.5 ${className}`
          : 'w-full max-h-0 opacity-0 overflow-hidden pointer-events-none m-0 p-0'
      }
    >
      <div className="max-w-5xl mx-auto px-5 lg:px-10 flex flex-col items-center">
        {isFilled && (
          <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#3f4945]/55 mb-1 select-none">
            Advertisement
          </span>
        )}
        <div className="w-full flex justify-center">
          <ins
            ref={insRef}
            className="adsbygoogle"
            style={{ display: 'block', width: '100%' }}
            data-ad-client={clientId}
            data-ad-slot={resolvedSlotId}
            data-ad-format="horizontal"
            data-full-width-responsive="true"
          />
        </div>
      </div>
    </section>
  )
}
