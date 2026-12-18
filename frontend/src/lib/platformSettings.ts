import {
  DEFAULT_PLATFORM_SETTINGS,
  normalizePlatformSettings,
  PlatformSettings,
  HeaderNoticeVariant,
} from './platformSettingsShared'
import { getCachedPlatformSettings } from './cachedPublicData'

export { DEFAULT_PLATFORM_SETTINGS, normalizePlatformSettings }
export type { PlatformSettings, HeaderNoticeVariant }

/**
 * Reads the singleton platform_settings row via Next.js server cache with graceful fallback.
 */
export async function getPlatformSettings(): Promise<PlatformSettings> {
  try {
    return await getCachedPlatformSettings()
  } catch {
    return { ...DEFAULT_PLATFORM_SETTINGS }
  }
}
