export type HeaderNoticeVariant = 'info' | 'warning' | 'critical' | 'success'

export interface PlatformSettings {
  id: number
  ticket_booking_enabled: boolean
  ticket_booking_unavailable_message: string
  whole_bus_booking_enabled: boolean
  whole_bus_booking_unavailable_message: string
  maintenance_mode: boolean
  maintenance_title: string
  maintenance_message: string
  header_notice_enabled: boolean
  header_notice_message: string
  header_notice_variant: HeaderNoticeVariant
  updated_by: string | null
  updated_at: string
}

export const DEFAULT_PLATFORM_SETTINGS: PlatformSettings = {
  id: 1,
  ticket_booking_enabled: true,
  ticket_booking_unavailable_message:
    'Ticket booking is temporarily unavailable. Please check back shortly.',
  whole_bus_booking_enabled: true,
  whole_bus_booking_unavailable_message:
    'Whole bus booking is temporarily unavailable. Please check back shortly.',
  maintenance_mode: false,
  maintenance_title: 'Server Under Maintenance',
  maintenance_message:
    'We are currently performing scheduled maintenance to improve your experience. Please check back shortly.',
  header_notice_enabled: false,
  header_notice_message: '',
  header_notice_variant: 'info',
  updated_by: null,
  updated_at: '',
}

const VALID_VARIANTS: ReadonlySet<string> = new Set(['info', 'warning', 'critical', 'success'])

/**
 * Coerces a raw database row into a well-typed PlatformSettings object with safe defaults.
 */
export function normalizePlatformSettings(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  row: Record<string, any> | null | undefined
): PlatformSettings {
  if (!row) return { ...DEFAULT_PLATFORM_SETTINGS }

  const variant =
    typeof row.header_notice_variant === 'string' && VALID_VARIANTS.has(row.header_notice_variant)
      ? (row.header_notice_variant as HeaderNoticeVariant)
      : 'info'

  return {
    id: typeof row.id === 'number' ? row.id : 1,
    ticket_booking_enabled:
      typeof row.ticket_booking_enabled === 'boolean' ? row.ticket_booking_enabled : true,
    ticket_booking_unavailable_message:
      typeof row.ticket_booking_unavailable_message === 'string' &&
      row.ticket_booking_unavailable_message.trim().length > 0
        ? row.ticket_booking_unavailable_message
        : DEFAULT_PLATFORM_SETTINGS.ticket_booking_unavailable_message,
    whole_bus_booking_enabled:
      typeof row.whole_bus_booking_enabled === 'boolean' ? row.whole_bus_booking_enabled : true,
    whole_bus_booking_unavailable_message:
      typeof row.whole_bus_booking_unavailable_message === 'string' &&
      row.whole_bus_booking_unavailable_message.trim().length > 0
        ? row.whole_bus_booking_unavailable_message
        : DEFAULT_PLATFORM_SETTINGS.whole_bus_booking_unavailable_message,
    maintenance_mode: typeof row.maintenance_mode === 'boolean' ? row.maintenance_mode : false,
    maintenance_title:
      typeof row.maintenance_title === 'string' && row.maintenance_title.trim().length > 0
        ? row.maintenance_title
        : DEFAULT_PLATFORM_SETTINGS.maintenance_title,
    maintenance_message:
      typeof row.maintenance_message === 'string' && row.maintenance_message.trim().length > 0
        ? row.maintenance_message
        : DEFAULT_PLATFORM_SETTINGS.maintenance_message,
    header_notice_enabled:
      typeof row.header_notice_enabled === 'boolean' ? row.header_notice_enabled : false,
    header_notice_message:
      typeof row.header_notice_message === 'string' ? row.header_notice_message : '',
    header_notice_variant: variant,
    updated_by: typeof row.updated_by === 'string' ? row.updated_by : null,
    updated_at: typeof row.updated_at === 'string' ? row.updated_at : '',
  }
}
