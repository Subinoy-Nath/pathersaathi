'use client'

import React, { useMemo } from 'react'
import {
  CustomBusSeatLayout,
  customToBusSeatLayout,
  generateBusSeatLayout,
} from '@/lib/busSeatLayout'

interface BusSeatMapProps {
  totalSeats: number
  customLayout?: CustomBusSeatLayout | null
  occupiedSeats: number[]
  selectedSeats: number[]
  onToggleSeat: (seatNumber: number) => void
  disabled?: boolean
}

function SeatButton({
  seatNumber,
  isSold,
  isSelected,
  disabled,
  onToggle,
}: {
  seatNumber: number
  isSold: boolean
  isSelected: boolean
  disabled?: boolean
  onToggle: (seatNumber: number) => void
}) {
  const isBlocked = isSold || Boolean(disabled)

  const stateClasses = isSold
    ? 'bg-slate-800 border-slate-900 text-slate-400 cursor-not-allowed shadow-inner opacity-95'
    : isSelected
    ? 'bg-gradient-to-b from-[#004d40] to-[#00796b] border-[#00342b] text-white shadow-md ring-2 ring-[#00affe]/60 scale-[1.03]'
    : 'bg-white border-[#004d40]/30 text-[#00342b] hover:border-[#00affe] hover:bg-[#e6f7ff] hover:text-[#004d40] active:scale-95 shadow-xs'

  const headrestClasses = isSold
    ? 'bg-slate-900'
    : isSelected
    ? 'bg-[#00affe]'
    : 'bg-[#004d40]/15 group-hover:bg-[#00affe]/50'

  const label = isSold
    ? `Seat ${seatNumber} (Sold)`
    : isSelected
    ? `Seat ${seatNumber} (Selected)`
    : `Seat ${seatNumber} (Available)`

  return (
    <button
      type="button"
      disabled={isBlocked}
      aria-disabled={isBlocked}
      aria-pressed={isSelected}
      aria-label={label}
      title={label}
      onClick={() => {
        if (!isBlocked) onToggle(seatNumber)
      }}
      className={`group relative flex flex-col items-center justify-center h-11 sm:h-12 w-full rounded-xl border-2 font-bold text-sm tabular-nums transition-all duration-150 select-none ${stateClasses}`}
    >
      <span
        aria-hidden="true"
        className={`w-6 h-1 rounded-full mb-0.5 transition-colors ${headrestClasses}`}
      />
      <span className={isSold ? 'line-through decoration-slate-500/70' : ''}>
        {seatNumber}
      </span>
    </button>
  )
}

function DoorBadge() {
  return (
    <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#e6ecea] border border-[#004d40]/15 text-[10px] font-bold uppercase tracking-wider text-[#3f4945]">
      <span className="material-symbols-outlined text-[15px] text-[#004d40]">
        sensor_door
      </span>
      <span>Door</span>
    </div>
  )
}

function DriverBadge() {
  return (
    <div
      className="flex flex-col items-center justify-center px-3 py-1.5 rounded-xl bg-slate-200/80 border border-slate-300 text-slate-600"
      title="Driver seat (not bookable)"
      aria-label="Driver seat"
    >
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="12" r="2.2" />
        <path d="M12 14.2V21" />
        <path d="M5.5 10.5l4.4 1" />
        <path d="M18.5 10.5l-4.4 1" />
      </svg>
      <span className="text-[9px] font-bold uppercase tracking-wider mt-0.5">
        Driver
      </span>
    </div>
  )
}

export default function BusSeatMap({
  totalSeats,
  customLayout,
  occupiedSeats,
  selectedSeats,
  onToggleSeat,
  disabled = false,
}: BusSeatMapProps) {
  const layout = useMemo(
    () =>
      customLayout
        ? customToBusSeatLayout(customLayout)
        : generateBusSeatLayout(totalSeats),
    [customLayout, totalSeats]
  )
  const soldSet = useMemo(() => new Set(occupiedSeats), [occupiedSeats])
  const selectedSet = useMemo(() => new Set(selectedSeats), [selectedSeats])

  const doorOnLeft = layout.doorPosition === 'front_left'

  return (
    <div className="w-full flex flex-col items-center">
      {/* Legend */}
      <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 mb-4 text-xs font-semibold text-[#3f4945]">
        <div className="flex items-center gap-2">
          <span className="w-4 h-4 rounded-md bg-white border-2 border-[#004d40]/35 inline-block" />
          <span>Available</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-4 h-4 rounded-md bg-gradient-to-b from-[#004d40] to-[#00796b] border-2 border-[#00342b] ring-1 ring-[#00affe]/60 inline-block" />
          <span>Selected</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-4 h-4 rounded-md bg-slate-800 border-2 border-slate-900 inline-block" />
          <span>Sold (Unavailable)</span>
        </div>
      </div>

      {/* Bus Body Shell */}
      <div className="w-full max-w-[360px] bg-gradient-to-b from-[#f0f5f4] to-[#f8fafb] border-2 border-[#004d40]/20 rounded-t-[2.25rem] rounded-b-3xl p-4 sm:p-5 shadow-inner relative">
        {/* Front Windshield */}
        <div className="mx-auto w-3/4 h-2.5 rounded-full bg-gradient-to-r from-[#004d40]/20 via-[#00affe]/40 to-[#004d40]/20 mb-2" />
        <div className="text-center text-[10px] font-bold tracking-[0.22em] text-[#3f4945]/70 uppercase mb-3">
          Front
        </div>

        {/* Door & Driver Row (excluded from seat numbering) */}
        <div className="flex items-center justify-between pb-3.5 mb-3.5 border-b-2 border-dashed border-[#004d40]/15">
          {doorOnLeft ? (
            <>
              <DoorBadge />
              <DriverBadge />
            </>
          ) : (
            <>
              <DriverBadge />
              <DoorBadge />
            </>
          )}
        </div>

        {/* Passenger Deck Rows */}
        <div className="space-y-2.5">
          {layout.rows.map((row) => {
            if (row.kind === 'last_row') {
              return (
                <div
                  key={`row-${row.rowIndex}`}
                  className="pt-2 border-t border-dashed border-[#004d40]/15 grid grid-cols-5 gap-2"
                >
                  {row.seats.map((seatNumber, idx) =>
                    seatNumber !== null ? (
                      <SeatButton
                        key={`${row.rowIndex}-${seatNumber}`}
                        seatNumber={seatNumber}
                        isSold={soldSet.has(seatNumber)}
                        isSelected={selectedSet.has(seatNumber)}
                        disabled={disabled}
                        onToggle={onToggleSeat}
                      />
                    ) : (
                      <div key={`last-empty-${row.rowIndex}-${idx}`} className="h-11 sm:h-12" />
                    )
                  )}
                </div>
              )
            }

            return (
              <div
                key={`row-${row.rowIndex}`}
                className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_22px_minmax(0,1fr)_minmax(0,1fr)] sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_28px_minmax(0,1fr)_minmax(0,1fr)] gap-y-2 gap-x-2 items-center"
              >
                {row.left.map((seatNumber, idx) =>
                  seatNumber !== null ? (
                    <SeatButton
                      key={`${row.rowIndex}-L-${seatNumber}`}
                      seatNumber={seatNumber}
                      isSold={soldSet.has(seatNumber)}
                      isSelected={selectedSet.has(seatNumber)}
                      disabled={disabled}
                      onToggle={onToggleSeat}
                    />
                  ) : (
                    <div key={`left-empty-${row.rowIndex}-${idx}`} className="h-11 sm:h-12" />
                  )
                )}

                {/* Central aisle */}
                <div aria-hidden="true" className="flex items-center justify-center h-full">
                  <span className="w-px h-6 bg-[#004d40]/10 rounded-full" />
                </div>

                {row.right.map((seatNumber, idx) =>
                  seatNumber !== null ? (
                    <SeatButton
                      key={`${row.rowIndex}-R-${seatNumber}`}
                      seatNumber={seatNumber}
                      isSold={soldSet.has(seatNumber)}
                      isSelected={selectedSet.has(seatNumber)}
                      disabled={disabled}
                      onToggle={onToggleSeat}
                    />
                  ) : (
                    <div key={`right-empty-${row.rowIndex}-${idx}`} className="h-11 sm:h-12" />
                  )
                )}
              </div>
            )
          })}
        </div>

        <div className="text-center text-[10px] font-bold tracking-[0.22em] text-[#3f4945]/60 uppercase mt-4">
          Rear • {layout.totalSeats} Seats
        </div>
      </div>
    </div>
  )
}
