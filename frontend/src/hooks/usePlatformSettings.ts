'use client'

import { PlatformSettings } from '@/lib/platformSettingsShared'
import { usePlatformSettingsContext } from '@/components/PlatformSettingsProvider'

/**
 * Reads live platform_settings from the single shared PlatformSettingsProvider.
 */
export function usePlatformSettings(initialSettings?: PlatformSettings): PlatformSettings {
  const ctxSettings = usePlatformSettingsContext()
  return ctxSettings || (initialSettings as PlatformSettings)
}
