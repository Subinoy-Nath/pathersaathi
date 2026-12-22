export const MAX_VEHICLE_IMAGES = 10
export const MAX_VEHICLE_IMAGE_BYTES = 2 * 1024 * 1024 // 2 MB

/**
 * Returns the deduplicated, ordered list of image URLs for a vehicle.
 * Supports both the new `image_urls` array and legacy single `image_url`.
 */
export function getVehicleImages(
  vehicle?: {
    image_url?: string | null
    image_urls?: string[] | null
  } | null
): string[] {
  if (!vehicle) return []

  const urls: string[] = []
  const seen = new Set<string>()

  const push = (val: string | null | undefined) => {
    const trimmed = typeof val === 'string' ? val.trim() : ''
    if (!trimmed || seen.has(trimmed)) return
    seen.add(trimmed)
    urls.push(trimmed)
  }

  if (Array.isArray(vehicle.image_urls)) {
    for (const u of vehicle.image_urls) {
      push(u)
    }
  }

  // Fallback for legacy rows where only image_url is populated
  if (urls.length === 0) {
    push(vehicle.image_url)
  }

  return urls
}

/**
 * Parses a JSON-encoded image_urls payload from FormData safely.
 */
export function parseImageUrlsJson(raw: FormDataEntryValue | null): string[] | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return []
  try {
    const parsed = JSON.parse(trimmed)
    if (!Array.isArray(parsed)) return null
    return parsed
      .filter((item): item is string => typeof item === 'string')
      .map((s) => s.trim())
      .filter(Boolean)
  } catch {
    return null
  }
}
