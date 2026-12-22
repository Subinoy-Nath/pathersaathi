'use client'

import { useMemo, useState } from 'react'
import ClearHistoryButton from '@/components/ClearHistoryButton'
import ExportBookingsButtons, { ExportableBookingRow } from '@/components/ExportBookingsButtons'
import BookingActionButtons from '@/components/BookingActionButtons'
import AnimatedTableBody from '@/components/AnimatedTableBody'
import { compareSeatIds, formatSeatNumbers } from '@/lib/busSeatLayout'

export interface OperatorBookingRow {
  id: string
  bookingReference: string
  isWholeVehicle: boolean
  status: string
  travelDate: string
  displayDate: string
  occasion: string
  customerName: string
  customerInitials: string
  callbackPhone: string | null
  accountPhone: string | null
  vehicleId: string | null
  vehicleName: string
  vehicleRegNo: string
  departureTimeLabel: string
  vehicleNames: string
  routeLabel: string
  routeSubLabel: string
  seatsRequested: number | null
  seatNumbers: number[] | null
  isPastDate: boolean
}

type DatePreset = 'all' | 'today' | 'upcoming' | 'past'
type ViewMode = 'seat_bookings' | 'whole_bus'

interface BusBookingFile {
  key: string
  vehicleName: string
  vehicleRegNo: string
  bookings: OperatorBookingRow[]
  activeSeats: number
  activeBookingsCount: number
  routes: string[]
  departures: string[]
}

interface OperatorBookingsSectionProps {
  bookings: OperatorBookingRow[]
  operatorName: string
  todayIstStr: string
}

function getTomorrowIst(todayIstStr: string): string {
  const [y, m, d] = todayIstStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + 1))
  return dt.toISOString().slice(0, 10)
}

function toExportRows(rows: OperatorBookingRow[]): ExportableBookingRow[] {
  return rows.map((b) => ({
    reference: b.bookingReference,
    type: b.isWholeVehicle ? 'Whole Bus' : 'Ticket',
    customerName: b.customerName,
    phone: b.callbackPhone || 'N/A',
    tripDetails: b.isWholeVehicle
      ? b.vehicleNames || '—'
      : `${b.routeLabel}${b.departureTimeLabel ? ` • ${b.departureTimeLabel}` : ''}`,
    date: b.travelDate || '—',
    occasion: b.isWholeVehicle ? b.occasion : '',
    seats: b.isWholeVehicle
      ? 'Whole Bus'
      : b.seatNumbers && b.seatNumbers.length > 0
        ? `${b.seatsRequested ?? ''} (#${formatSeatNumbers(b.seatNumbers)})`
        : String(b.seatsRequested ?? '—'),
    status: b.status,
  }))
}

export default function OperatorBookingsSection({
  bookings,
  operatorName,
  todayIstStr,
}: OperatorBookingsSectionProps) {
  const tomorrowIstStr = useMemo(() => getTomorrowIst(todayIstStr), [todayIstStr])

  const [viewMode, setViewMode] = useState<ViewMode>('seat_bookings')
  const [fileDate, setFileDate] = useState<string>(todayIstStr)
  const [expandedBusKeys, setExpandedBusKeys] = useState<Record<string, boolean>>({})

  const [showFilters, setShowFilters] = useState(false)
  const [preset, setPreset] = useState<DatePreset>('all')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')

  const hasActiveFilter = preset !== 'all' || Boolean(fromDate) || Boolean(toDate)

  const seatBookings = useMemo(
    () => bookings.filter((b) => !b.isWholeVehicle),
    [bookings]
  )

  const wholeBusBookings = useMemo(
    () => bookings.filter((b) => b.isWholeVehicle),
    [bookings]
  )

  const filteredWholeBusBookings = useMemo(() => {
    return wholeBusBookings.filter((b) => {
      const d = b.travelDate
      if (fromDate || toDate) {
        if (!d) return false
        if (fromDate && d < fromDate) return false
        if (toDate && d > toDate) return false
        return true
      }

      if (preset === 'today') return d === todayIstStr
      if (preset === 'upcoming') return Boolean(d && d >= todayIstStr)
      if (preset === 'past') return Boolean(d && d < todayIstStr)
      return true
    })
  }, [wholeBusBookings, preset, fromDate, toDate, todayIstStr])

  // Group seat bookings for the selected day into separate per-bus booking files
  const busFiles: BusBookingFile[] = useMemo(() => {
    const groups = new Map<string, BusBookingFile>()
    for (const b of seatBookings) {
      if (fileDate && b.travelDate !== fileDate) continue

      const key = b.vehicleId || b.vehicleName || 'unknown-bus'
      let file = groups.get(key)
      if (!file) {
        file = {
          key,
          vehicleName: b.vehicleName || 'Bus',
          vehicleRegNo: b.vehicleRegNo || '',
          bookings: [],
          activeSeats: 0,
          activeBookingsCount: 0,
          routes: [],
          departures: [],
        }
        groups.set(key, file)
      }
      file.bookings.push(b)
      if (b.status !== 'rejected' && b.status !== 'cancelled') {
        file.activeBookingsCount += 1
        file.activeSeats += b.seatNumbers?.length || b.seatsRequested || 0
      }
      if (b.routeLabel && !file.routes.includes(b.routeLabel)) {
        file.routes.push(b.routeLabel)
      }
      if (b.departureTimeLabel && !file.departures.includes(b.departureTimeLabel)) {
        file.departures.push(b.departureTimeLabel)
      }
    }

    return Array.from(groups.values())
      .map((f) => ({
        ...f,
        bookings: [...f.bookings].sort((a, b) => {
          const seatA = a.seatNumbers?.[0]
          const seatB = b.seatNumbers?.[0]
          if (seatA !== undefined && seatB !== undefined) return compareSeatIds(seatA, seatB)
          if (seatA !== undefined) return -1
          if (seatB !== undefined) return 1
          return 0
        }),
      }))
      .sort((a, b) =>
        a.vehicleName.localeCompare(b.vehicleName, undefined, { numeric: true, sensitivity: 'base' })
      )
  }, [seatBookings, fileDate])

  const wholeBusCountForDate = useMemo(
    () =>
      wholeBusBookings.filter((b) => !fileDate || b.travelDate === fileDate).length,
    [wholeBusBookings, fileDate]
  )

  const wholeBusExportRows = useMemo(
    () => toExportRows(filteredWholeBusBookings),
    [filteredWholeBusBookings]
  )

  const toggleBusFile = (key: string) => {
    setExpandedBusKeys((prev) => ({
      ...prev,
      [key]: !(prev[key] ?? true),
    }))
  }

  const selectPreset = (next: DatePreset) => {
    setPreset(next)
    setFromDate('')
    setToDate('')
  }

  const clearFilters = () => {
    setPreset('all')
    setFromDate('')
    setToDate('')
  }

  const renderStatusBadge = (status: string) => (
    <span
      className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider ${
        status === 'pending'
          ? 'bg-yellow-100 text-yellow-800'
          : status === 'approved'
            ? 'bg-green-100 text-green-700'
            : status === 'rejected'
              ? 'bg-red-100 text-red-700'
              : 'bg-gray-200 text-gray-800'
      }`}
    >
      {status}
    </span>
  )

  const renderBookingTableRows = (rows: OperatorBookingRow[]) =>
    rows.map((b) => (
      <tr
        key={b.id}
        className="hover:bg-[#00342b]/5 transition-colors group block w-full md:table-row bg-white/40 md:bg-transparent rounded-2xl md:rounded-none border border-white/60 md:border-none p-4 mb-4 md:mb-0 shadow-sm md:shadow-none"
      >
        <td className="px-0 md:px-6 py-2 md:py-4 block w-full md:table-cell border-b border-[#bfc9c4]/20 md:border-none">
          <div className="md:hidden text-[10px] font-bold text-[#3f4945] uppercase tracking-wider mb-1">Reference</div>
          <div className="font-mono text-[#00affe] font-bold text-lg md:text-base">{b.bookingReference}</div>
          {b.isWholeVehicle && (
            <span className="inline-block mt-1 bg-purple-100 text-purple-800 text-[10px] uppercase tracking-wider font-bold px-2 py-0.5 rounded">
              Whole Bus
            </span>
          )}
        </td>
        <td className="px-0 md:px-6 py-3 md:py-4 block w-full md:table-cell border-b border-[#bfc9c4]/20 md:border-none">
          <div className="md:hidden text-[10px] font-bold text-[#3f4945] uppercase tracking-wider mb-2">Customer</div>
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-full bg-[#afefdd] flex items-center justify-center text-[#00201a] font-bold text-[12px]">
              {b.customerInitials}
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-sm font-semibold text-[#191c1d]">{b.customerName}</span>
              {b.callbackPhone ? (
                <div className="flex flex-col items-start gap-1">
                  <a
                    href={`tel:${b.callbackPhone}`}
                    className="inline-flex items-center gap-1 text-xs font-bold text-[#006493] bg-[#e6f7ff] hover:bg-[#d1efff] border border-[#00affe]/30 px-2.5 py-1 rounded-lg transition w-fit"
                    title={`Call ${b.callbackPhone}`}
                  >
                    <span className="material-symbols-outlined text-[14px]">call</span>
                    {b.callbackPhone}
                  </a>
                  {b.accountPhone && b.accountPhone !== b.callbackPhone && (
                    <span className="text-[11px] text-[#3f4945]">Account: {b.accountPhone}</span>
                  )}
                </div>
              ) : (
                <span className="text-xs text-[#3f4945]">N/A</span>
              )}
            </div>
          </div>
        </td>
        <td className="px-0 md:px-6 py-3 md:py-4 block w-full md:table-cell border-b border-[#bfc9c4]/20 md:border-none">
          <div className="md:hidden text-[10px] font-bold text-[#3f4945] uppercase tracking-wider mb-2">Trip Details</div>
          <div className="flex flex-col">
            {b.isWholeVehicle ? (
              <>
                <span className="text-sm font-medium text-[#191c1d]">Vehicles:</span>
                <span className="text-xs text-[#3f4945]">{b.vehicleNames || '—'}</span>
              </>
            ) : (
              <>
                <span className="text-sm font-medium text-[#191c1d]">{b.routeLabel}</span>
                <span className="text-xs text-[#3f4945]">{b.routeSubLabel}</span>
              </>
            )}
          </div>
        </td>
        <td className="px-0 md:px-6 py-3 md:py-4 text-sm text-[#191c1d] block w-full md:table-cell border-b border-[#bfc9c4]/20 md:border-none">
          <div className="md:hidden text-[10px] font-bold text-[#3f4945] uppercase tracking-wider mb-1">Date</div>
          {b.isWholeVehicle ? (
            <>
              <div className="font-medium">{b.displayDate}</div>
              {b.occasion && (
                <div className="text-xs text-[#3f4945] mt-0.5 italic">{b.occasion}</div>
              )}
            </>
          ) : (
            <div className="font-medium">{b.travelDate}</div>
          )}
        </td>
        <td className="px-0 md:px-6 py-3 md:py-4 text-sm text-[#191c1d] text-left md:text-center font-bold block w-full md:table-cell border-b border-[#bfc9c4]/20 md:border-none">
          <div className="md:hidden text-[10px] font-bold text-[#3f4945] uppercase tracking-wider mb-1">Seats</div>
          {b.isWholeVehicle ? (
            'Whole Bus'
          ) : (
            <div className="flex flex-col md:items-center gap-0.5">
              <span>{b.seatsRequested}</span>
              {b.seatNumbers && b.seatNumbers.length > 0 && (
                <span className="text-[11px] font-semibold text-[#004d40] bg-[#004d40]/10 px-2 py-0.5 rounded-md w-fit">
                  #{formatSeatNumbers(b.seatNumbers)}
                </span>
              )}
            </div>
          )}
        </td>
        <td className="px-0 md:px-6 pt-4 pb-2 md:py-4 block w-full md:table-cell">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            {renderStatusBadge(b.status)}
            <BookingActionButtons
              bookingId={b.id}
              currentStatus={b.status}
              customerPhone={b.callbackPhone || undefined}
              bookingReference={b.bookingReference}
              isPastDate={b.isPastDate}
            />
          </div>
        </td>
      </tr>
    ))

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          <h2 className="text-xl font-bold text-[#00342b]">
            {viewMode === 'seat_bookings' ? 'Seat Bookings' : 'Whole Bus Bookings'}
          </h2>
          <div className="inline-flex items-center gap-1 p-1 bg-[#e6ecea] rounded-xl border border-[#004d40]/10">
            <button
              type="button"
              onClick={() => setViewMode('seat_bookings')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition inline-flex items-center gap-1.5 ${
                viewMode === 'seat_bookings'
                  ? 'bg-white text-[#00342b] shadow-sm'
                  : 'text-[#3f4945] hover:text-[#00342b]'
              }`}
            >
              <span className="material-symbols-outlined text-[15px]">event_seat</span>
              Seat Bookings
              <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded-full bg-[#e2f1ec] text-[#004d40]">
                {seatBookings.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('whole_bus')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition inline-flex items-center gap-1.5 ${
                viewMode === 'whole_bus'
                  ? 'bg-white text-[#00342b] shadow-sm'
                  : 'text-[#3f4945] hover:text-[#00342b]'
              }`}
            >
              <span className="material-symbols-outlined text-[15px]">directions_bus</span>
              Whole Bus
              <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded-full bg-purple-100 text-purple-800">
                {wholeBusBookings.length}
              </span>
            </button>
          </div>
          {viewMode === 'whole_bus' && hasActiveFilter && (
            <span className="text-xs font-bold text-[#006493] bg-[#e6f7ff] border border-[#00affe]/30 px-2.5 py-0.5 rounded-full">
              {filteredWholeBusBookings.length} of {wholeBusBookings.length}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ClearHistoryButton />
          {viewMode === 'whole_bus' && (
            <>
              <ExportBookingsButtons
                rows={wholeBusExportRows}
                operatorName={operatorName}
                reportTitle="Pather Saathi - Whole Bus Charter Report"
                filenameBase={`pathersaathi-whole-bus-${fromDate || toDate || preset}`}
              />
              <button
                type="button"
                onClick={() => setShowFilters((prev) => !prev)}
                aria-expanded={showFilters}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold hover:-translate-y-0.5 transition-all duration-200 inline-flex items-center gap-1.5 border ${
                  showFilters || hasActiveFilter
                    ? 'bg-[#004d40] text-white border-[#004d40]'
                    : 'bg-[#e6e8e9] text-[#00342b] border-transparent hover:bg-[#d8dbdc]'
                }`}
                title="Filter whole bus bookings by travel date"
              >
                <span className="material-symbols-outlined text-[15px]">filter_list</span>
                Filters
                {hasActiveFilter && (
                  <span className="w-2 h-2 rounded-full bg-[#00affe]" aria-hidden="true" />
                )}
              </button>
            </>
          )}
        </div>
      </div>

      {/* SECTION 1: Seat Bookings (Separate Daily Booking File per Bus) */}
      {viewMode === 'seat_bookings' ? (
        <div className="space-y-4">
          <div className="glass-card rounded-2xl border border-[#004d40]/15 bg-white/80 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-[#3f4945]">
                Day File:
              </span>
              <button
                type="button"
                onClick={() => setFileDate(todayIstStr)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                  fileDate === todayIstStr
                    ? 'bg-[#004d40] text-white border-[#004d40]'
                    : 'bg-white text-[#3f4945] border-[#bfc9c4]/60 hover:bg-gray-50'
                }`}
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => setFileDate(tomorrowIstStr)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                  fileDate === tomorrowIstStr
                    ? 'bg-[#004d40] text-white border-[#004d40]'
                    : 'bg-white text-[#3f4945] border-[#bfc9c4]/60 hover:bg-gray-50'
                }`}
              >
                Tomorrow
              </button>
              <input
                type="date"
                aria-label="Select booking file date"
                value={fileDate}
                onChange={(e) => setFileDate(e.target.value)}
                className="rounded-xl border border-[#bfc9c4] bg-white px-3 py-1.5 text-xs font-semibold text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-bold text-[#00342b] bg-[#e2f1ec] px-2.5 py-1 rounded-full">
                {busFiles.length} bus file{busFiles.length === 1 ? '' : 's'}
              </span>
              {wholeBusCountForDate > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setViewMode('whole_bus')
                    setFromDate(fileDate)
                    setToDate(fileDate)
                    setPreset('all')
                  }}
                  className="font-bold text-purple-800 bg-purple-100 hover:bg-purple-200 px-2.5 py-1 rounded-full transition"
                >
                  {wholeBusCountForDate} whole bus charter{wholeBusCountForDate === 1 ? '' : 's'} →
                </button>
              )}
            </div>
          </div>

          {busFiles.length === 0 ? (
            <div className="glass-card rounded-2xl border border-white/40 py-16 px-6 text-center shadow-sm">
              <div className="w-16 h-16 rounded-full bg-[#e2f1ec] flex items-center justify-center mx-auto mb-3 text-[#004d40]">
                <span className="material-symbols-outlined text-[32px]">folder_off</span>
              </div>
              <h3 className="text-lg font-bold text-[#00342b]">
                No Seat Booking Files for {fileDate || 'Selected Date'}
              </h3>
              <p className="text-xs text-[#3f4945] mt-1 max-w-md mx-auto">
                Each bus gets its own daily booking file automatically once passengers reserve seats for that date.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {busFiles.map((file) => {
                const isExpanded = expandedBusKeys[file.key] ?? true
                const fileExportRows = toExportRows(file.bookings)
                const safeBusName = file.vehicleName || 'bus'
                const filenameBase = `pathersaathi-${safeBusName}-${fileDate || 'all'}`
                const subtitle = `Bus: ${safeBusName}${file.vehicleRegNo ? ` (${file.vehicleRegNo})` : ''}  |  Date: ${fileDate || 'All'}  |  Active Seats: ${file.activeSeats}  |  Bookings: ${file.activeBookingsCount}`

                return (
                  <div
                    key={file.key}
                    className="glass-card rounded-2xl border border-[#004d40]/15 overflow-hidden shadow-lg shadow-[#00342b]/5"
                  >
                    {/* Bus Booking File Header */}
                    <div className="px-5 py-4 bg-gradient-to-r from-[#f0f7f5] to-white border-b border-[#bfc9c4]/30 flex flex-wrap items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => toggleBusFile(file.key)}
                        className="flex items-center gap-3 text-left min-w-0 flex-1"
                      >
                        <div className="w-10 h-10 rounded-xl bg-[#004d40] text-white flex items-center justify-center shrink-0">
                          <span className="material-symbols-outlined text-[22px]">directions_bus</span>
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-base font-extrabold text-[#00342b] truncate">
                              {file.vehicleName}
                            </h3>
                            {file.vehicleRegNo && (
                              <span className="text-[11px] font-mono font-semibold bg-white border border-[#bfc9c4]/60 text-[#3f4945] px-2 py-0.5 rounded-md">
                                {file.vehicleRegNo}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[#3f4945] mt-0.5 truncate">
                            {file.routes.join(' | ') || 'Route'}
                            {file.departures.length > 0 ? ` • ${file.departures.join(', ')}` : ''}
                          </p>
                        </div>
                      </button>

                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-[#004d40] bg-[#e2f1ec] px-2.5 py-1 rounded-full">
                          {file.activeSeats} seat{file.activeSeats === 1 ? '' : 's'} booked
                        </span>
                        <span className="text-xs font-semibold text-[#3f4945] bg-white border border-[#bfc9c4]/50 px-2.5 py-1 rounded-full">
                          {file.bookings.length} record{file.bookings.length === 1 ? '' : 's'}
                        </span>
                        <ExportBookingsButtons
                          rows={fileExportRows}
                          operatorName={operatorName}
                          label="Export PDF"
                          reportTitle={`${safeBusName} - Daily Booking File`}
                          reportSubtitle={subtitle}
                          filenameBase={filenameBase}
                        />
                        <button
                          type="button"
                          onClick={() => toggleBusFile(file.key)}
                          aria-label={isExpanded ? 'Collapse bus file' : 'Expand bus file'}
                          className="w-8 h-8 rounded-lg bg-white border border-[#bfc9c4]/50 hover:bg-gray-50 flex items-center justify-center text-[#00342b] transition"
                        >
                          <span className="material-symbols-outlined text-[18px]">
                            {isExpanded ? 'expand_less' : 'expand_more'}
                          </span>
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="overflow-x-auto glass-scroll">
                        <table className="w-full text-left border-collapse block md:table">
                          <thead className="hidden md:table-header-group">
                            <tr className="bg-[#f4f7f6] border-b border-[#bfc9c4]/40">
                              <th className="px-6 py-3 text-xs text-[#00342b] font-bold uppercase tracking-wider">Reference</th>
                              <th className="px-6 py-3 text-xs text-[#00342b] font-bold uppercase tracking-wider">Customer</th>
                              <th className="px-6 py-3 text-xs text-[#00342b] font-bold uppercase tracking-wider">Trip Details</th>
                              <th className="px-6 py-3 text-xs text-[#00342b] font-bold uppercase tracking-wider">Date</th>
                              <th className="px-6 py-3 text-xs text-[#00342b] font-bold text-center uppercase tracking-wider">Seats</th>
                              <th className="px-6 py-3 text-xs text-[#00342b] font-bold uppercase tracking-wider">Status &amp; Actions</th>
                            </tr>
                          </thead>
                          <AnimatedTableBody className="divide-y divide-[#bfc9c4]/20 block w-full md:table-row-group">
                            {renderBookingTableRows(file.bookings)}
                          </AnimatedTableBody>
                        </table>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      ) : (
        /* SECTION 2: Whole Bus Charter Bookings (Separate from Seat Bookings) */
        <>
          {showFilters && (
            <div className="glass-card rounded-2xl border border-[#004d40]/15 bg-white/80 p-4 shadow-sm space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'all', label: 'All Dates' },
                      { id: 'today', label: 'Today' },
                      { id: 'upcoming', label: 'Upcoming' },
                      { id: 'past', label: 'Past' },
                    ] as const
                  ).map((item) => {
                    const active = !fromDate && !toDate && preset === item.id
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => selectPreset(item.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                          active
                            ? 'bg-[#004d40] text-white border-[#004d40]'
                            : 'bg-white text-[#3f4945] border-[#bfc9c4]/60 hover:bg-gray-50'
                        }`}
                      >
                        {item.label}
                      </button>
                    )
                  })}
                </div>

                {hasActiveFilter && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="text-xs font-bold text-[#006493] hover:underline inline-flex items-center gap-1"
                  >
                    <span className="material-symbols-outlined text-[15px]">close</span>
                    Clear Filters
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-[#bfc9c4]/25">
                <div className="space-y-1">
                  <label htmlFor="operator-filter-from" className="text-[11px] font-bold uppercase tracking-wider text-[#3f4945]">
                    From Date
                  </label>
                  <input
                    id="operator-filter-from"
                    type="date"
                    value={fromDate}
                    max={toDate || undefined}
                    onChange={(e) => {
                      setFromDate(e.target.value)
                      setPreset('all')
                    }}
                    className="w-full rounded-xl border border-[#bfc9c4] bg-white px-3 py-2 text-xs font-semibold text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="operator-filter-to" className="text-[11px] font-bold uppercase tracking-wider text-[#3f4945]">
                    To Date
                  </label>
                  <input
                    id="operator-filter-to"
                    type="date"
                    value={toDate}
                    min={fromDate || undefined}
                    onChange={(e) => {
                      setToDate(e.target.value)
                      setPreset('all')
                    }}
                    className="w-full rounded-xl border border-[#bfc9c4] bg-white px-3 py-2 text-xs font-semibold text-[#00342b] outline-none focus:ring-2 focus:ring-[#00affe]"
                  />
                </div>
              </div>
            </div>
          )}

          <div className="glass-card rounded-2xl border border-white/40 overflow-hidden shadow-xl shadow-[#00342b]/5">
            <div className="overflow-x-auto glass-scroll">
              <table className="w-full text-left border-collapse block md:table">
                <thead className="hidden md:table-header-group">
                  <tr className="bg-[#e6e8e9] border-b border-[#bfc9c4]/50">
                    <th className="px-6 py-4 text-sm text-[#00342b] font-bold uppercase tracking-wider">Reference</th>
                    <th className="px-6 py-4 text-sm text-[#00342b] font-bold uppercase tracking-wider">Customer</th>
                    <th className="px-6 py-4 text-sm text-[#00342b] font-bold uppercase tracking-wider">Vehicles</th>
                    <th className="px-6 py-4 text-sm text-[#00342b] font-bold uppercase tracking-wider">Date &amp; Occasion</th>
                    <th className="px-6 py-4 text-sm text-[#00342b] font-bold text-center uppercase tracking-wider">Type</th>
                    <th className="px-6 py-4 text-sm text-[#00342b] font-bold uppercase tracking-wider">Status &amp; Actions</th>
                  </tr>
                </thead>
                <AnimatedTableBody className="divide-y divide-[#bfc9c4]/20 block w-full md:table-row-group">
                  {wholeBusBookings.length === 0 ? (
                    <tr className="block w-full md:table-row">
                      <td colSpan={6} className="py-20 text-center block w-full md:table-cell relative overflow-hidden">
                        <div className="absolute inset-0 bg-gradient-to-b from-[#f8fafb]/0 via-[#e2f1ec]/20 to-[#f8fafb]/0"></div>
                        <div className="flex flex-col items-center justify-center gap-4 relative z-10">
                          <div className="w-20 h-20 rounded-full bg-gradient-to-br from-purple-100 to-white flex items-center justify-center mb-2 shadow-[0_8px_16px_rgba(126,34,206,0.08)] border border-white/80">
                            <span className="material-symbols-outlined text-[40px] text-purple-600">directions_bus</span>
                          </div>
                          <h3 className="text-xl font-bold text-[#00342b]">No Whole Bus Bookings Yet</h3>
                          <p className="text-sm text-[#3f4945] max-w-md mx-auto leading-relaxed">
                            Whole-bus charter requests for weddings, picnics, and events will appear here separately from regular seat bookings.
                          </p>
                        </div>
                      </td>
                    </tr>
                  ) : filteredWholeBusBookings.length === 0 ? (
                    <tr className="block w-full md:table-row">
                      <td colSpan={6} className="py-16 text-center block w-full md:table-cell">
                        <div className="flex flex-col items-center justify-center gap-3">
                          <span className="material-symbols-outlined text-[40px] text-gray-400">event_busy</span>
                          <h3 className="text-lg font-bold text-[#00342b]">No Whole Bus Bookings for Selected Date</h3>
                          <p className="text-xs text-[#3f4945]">Try adjusting your date filter or viewing all whole bus bookings.</p>
                          <button
                            type="button"
                            onClick={clearFilters}
                            className="mt-1 px-4 py-1.5 rounded-lg bg-[#004d40] text-white text-xs font-bold hover:bg-[#00382d] transition"
                          >
                            Show All Whole Bus Bookings
                          </button>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    renderBookingTableRows(filteredWholeBusBookings)
                  )}
                </AnimatedTableBody>
              </table>
            </div>
          </div>
        </>
      )}
    </section>
  )
}
