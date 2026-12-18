'use client'

import React, { createContext, useContext, useEffect, useState } from 'react'
import { createClient } from '@/utils/supabase/client'
import {
  PlatformSettings,
  DEFAULT_PLATFORM_SETTINGS,
  normalizePlatformSettings,
} from '@/lib/platformSettingsShared'

const PlatformSettingsContext = createContext<PlatformSettings>(DEFAULT_PLATFORM_SETTINGS)

interface PlatformSettingsProviderProps {
  initialSettings: PlatformSettings
  children: React.ReactNode
}

/**
 * Maintains a single Realtime subscription to platform_settings for the entire app tree.
 */
export function PlatformSettingsProvider({
  initialSettings,
  children,
}: PlatformSettingsProviderProps) {
  const [prevInitial, setPrevInitial] = useState<PlatformSettings>(initialSettings)
  const [settings, setSettings] = useState<PlatformSettings>(initialSettings)

  if (prevInitial !== initialSettings) {
    setPrevInitial(initialSettings)
    setSettings(initialSettings)
  }

  useEffect(() => {
    const supabase = createClient()
    const channel = supabase
      .channel('platform-settings-global')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'platform_settings',
          filter: 'id=eq.1',
        },
        (payload) => {
          if (payload.new && typeof payload.new === 'object') {
            setSettings(normalizePlatformSettings(payload.new))
          }
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [])

  return (
    <PlatformSettingsContext.Provider value={settings}>
      {children}
    </PlatformSettingsContext.Provider>
  )
}

export function usePlatformSettingsContext(): PlatformSettings {
  return useContext(PlatformSettingsContext)
}
