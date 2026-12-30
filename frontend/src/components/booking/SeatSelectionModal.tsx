'use client'

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { createClient } from '@/utils/supabase/client'
import { createTicketBooking, getScheduleSeatMap } from '@/app/actions'
import { CustomBusSeatLayout, compareSeatIds, formatSeatNumbers } from '@/lib/busSeatLayout'
import BusSeatMap from './BusSeatMap'

export interface SeatModalSchedule {
  id: string
  departure_time: string
  arrival_time: string
  available_seats: number
  total_seats: number
  base_fare: number | null
  vehicles: {
    name: string
    registration_number: string | null
    is_ac?: boolean
  } | null
}

export interface SeatBookingResult {
  success: boolean
  error?: string
  booking_reference?: string
  operator_whatsapp?: string
  seat_numbers?: number[]
  message?: string
}

interface SeatSelectionModalProps {
  schedule: SeatModalSchedule
  travelDate: string
  requestedSeatsHint: number
  pickupId?: string
  destinationId?: string
  onClose: () => void
  onBooked: (result: SeatBookingResult) => void
}

const MAX_SEATS_PER_BOOKING = 20
const POLL_INTERVAL_MS = 8000

export default function SeatSelectionModal({
  schedule,
  travelDate,
  requestedSeatsHint,
  pickupId,
  destinationId,
  onClose,
  onBooked,
}: SeatSelectionModalProps) {
  const supabase = useMemo(() => createClient(), [])

  const [totalSeats, setTotalSeats] = useState<number>(schedule.total_seats)
  const [availableSeats, setAvailableSeats] = useState<number>(schedule.available_seats)
  const [occupiedSeats, setOccupiedSeats] = useState<number[]>([])
  const [customLayout, setCustomLayout] = useState<CustomBusSeatLayout | null>(null)
  const [selectedSeats, setSelectedSeats] = useState<number[]>([])
  const [loading, setLoading] = useState<boolean>(true)
  const [submitting, setSubmitting] = useState<boolean>(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [migrationWarning, setMigrationWarning] = useState<string | null>(null)
  const submittingRef = useRef<boolean>(false)

  const refreshSeatMap = useCallback(
    async () => {
      try {
        const res = await getScheduleSeatMap(schedule.id)
        if (!res.success) {
          setErrorMsg(res.error || 'Could not load seat layout.')
          return
        }
        const occupied = res.occupiedSeats || []
        setTotalSeats(res.totalSeats || schedule.total_seats)
        setAvailableSeats(res.availableSeats ?? schedule.available_seats)
        setOccupiedSeats(occupied)
        setCustomLayout(res.customLayout || null)
        setMigrationWarning(res.warning || null)

        const soldSet = new Set(occupied)
        setSelectedSeats((prev) => {
          const removed = prev.filter((s) => soldSet.has(s))
          if (removed.length > 0) {
            setErrorMsg(
              `Seat ${formatSeatNumbers(removed)} was just booked by another passenger and has been locked.`
            )
            return prev.filter((s) => !soldSet.has(s))
          }
          return prev
        })
      } catch {
        setErrorMsg('Unable to refresh live seat availability.')
      } finally {
        setLoading(false)
      }
    },
    [schedule.available_seats, schedule.id, schedule.total_seats]
  )

  useEffect(() => {
    const initialLoad = setTimeout(() => {
      void refreshSeatMap()
    }, 0)

    const channel = supabase
      .channel(`seat-map-${schedule.id}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'schedules',
          filter: `id=eq.${schedule.id}`,
        },
        () => {
          void refreshSeatMap()
        }
      )
      .subscribe()

    const pollId = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshSeatMap()
      }
    }, POLL_INTERVAL_MS)

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose()
    }
    window.addEventListener('keydown', handleKeyDown)

    return () => {
      clearTimeout(initialLoad)
      clearInterval(pollId)
      window.removeEventListener('keydown', handleKeyDown)
      supabase.removeChannel(channel)
    }
  }, [onClose, refreshSeatMap, schedule.id, submitting, supabase])

  const targetSeats = Math.max(1, Math.min(requestedSeatsHint || 1, MAX_SEATS_PER_BOOKING))
  const maxSelectable = Math.min(targetSeats, Math.max(availableSeats, 0))
  const unmappedLegacySeats = Math.max(0, totalSeats - occupiedSeats.length - availableSeats)

  const handleToggleSeat = (seatNumber: number) => {
    setErrorMsg(null)
    if (occupiedSeats.includes(seatNumber)) return

    if (selectedSeats.includes(seatNumber)) {
      setSelectedSeats((prev) => prev.filter((s) => s !== seatNumber))
      return
    }

    if (selectedSeats.length >= maxSelectable) {
      const msg =
        maxSelectable === 0
          ? 'No seats are currently available on this bus.'
          : `Already selected! You chose ${maxSelectable} seat${maxSelectable === 1 ? '' : 's'}. Deselect a seat to pick another.`
      setErrorMsg(msg)
      toast.warning(msg)
      return
    }

    setSelectedSeats((prev) => [...prev, seatNumber].sort(compareSeatIds))
  }

  const handleConfirmBooking = async () => {
    if (submittingRef.current) return
    if (selectedSeats.length === 0) {
      setErrorMsg('Please tap at least one available seat on the bus layout.')
      return
    }

    submittingRef.current = true
    setSubmitting(true)
    setErrorMsg(null)

    try {
      const formData = new FormData()
      formData.set('scheduleId', schedule.id)
      formData.set('travelDate', travelDate)
      formData.set('seats', String(selectedSeats.length))
      formData.set('seatNumbers', JSON.stringify(selectedSeats))
      if (pickupId) formData.set('pickupId', pickupId)
      if (destinationId) formData.set('destinationId', destinationId)

      const res = await createTicketBooking(formData)

      if (res.success) {
        onBooked({
          ...res,
          seat_numbers: res.seat_numbers || selectedSeats,
        })
        return
      }

      if (res.error === 'AUTH_REQUIRED') {
        onBooked(res)
        return
      }

      if (res.error === 'SEAT_TAKEN') {
        await refreshSeatMap()
        const taken = Array.isArray(res.taken_seats) ? res.taken_seats : []
        if (taken.length > 0) {
          setOccupiedSeats((prev) =>
            Array.from(new Set([...prev, ...taken])).sort(compareSeatIds)
          )
          setSelectedSeats((prev) => prev.filter((s) => !taken.includes(s)))
          setErrorMsg(
            `Seat ${formatSeatNumbers(taken)} was just booked by another passenger. Please choose another seat.`
          )
        } else {
          setErrorMsg('One or more selected seats were just taken. Please pick again.')
        }
        return
      }

      setErrorMsg(res.error || 'Booking failed. Please try again.')
    } catch {
      setErrorMsg('An unexpected error occurred. Please try again.')
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  const depTime = new Date(schedule.departure_time).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  })
  const arrTime = new Date(schedule.arrival_time).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  })
  const farePerSeat = schedule.base_fare || 0
  const totalFare = farePerSeat * selectedSeats.length

  return (
    <div
      className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center bg-[#001712]/60 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="seat-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose()
      }}
    >
      <div className="relative w-full sm:max-w-lg max-h-[92vh] bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl border border-white/60 flex flex-col overflow-hidden">
        {submitting && (
          <div
            role="status"
            aria-live="polite"
            className="absolute inset-0 z-30 bg-white/80 backdrop-blur-[2px] flex flex-col items-center justify-center gap-3 p-6 text-center"
          >
            <span className="animate-spin material-symbols-outlined text-4xl text-[#004d40]">
              progress_activity
            </span>
            <p className="text-base font-extrabold text-[#00342b]">
              Processing your request...
            </p>
            <p className="text-xs font-medium text-[#3f4945] max-w-xs">
              Please wait and do not click again or close this window while we reserve your seat{selectedSeats.length === 1 ? '' : 's'}.
            </p>
          </div>
        )}
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-[#00342b] to-[#004d40] text-white flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 id="seat-modal-title" className="text-lg font-extrabold truncate">
                {schedule.vehicles?.name || 'Bus'}
              </h3>
              {schedule.vehicles?.is_ac ? (
                <span className="text-[10px] px-1.5 py-0.5 bg-[#00affe]/25 text-[#d7f3ff] border border-[#00affe]/40 rounded font-bold">
                  AC
                </span>
              ) : (
                <span className="text-[10px] px-1.5 py-0.5 bg-white/15 text-white/90 rounded font-bold">
                  Non-AC
                </span>
              )}
            </div>
            <p className="text-xs text-white/80 mt-1 flex items-center gap-2 flex-wrap">
              <span className="font-semibold">
                {depTime} → {arrTime}
              </span>
              <span>•</span>
              <span>{travelDate}</span>
              <span>•</span>
              <span className="font-bold text-[#7ee3ff]">
                {availableSeats} of {totalSeats} open
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close seat selection"
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition shrink-0 disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Scrollable Seat Map Area */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-3 bg-[#f8fafb]">
          {errorMsg && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-semibold flex items-start gap-2"
            >
              <span className="material-symbols-outlined text-[16px] shrink-0 mt-0.5">
                error
              </span>
              <span>{errorMsg}</span>
            </div>
          )}

          {migrationWarning && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium flex items-start gap-2">
              <span className="material-symbols-outlined text-[16px] shrink-0 mt-0.5">
                info
              </span>
              <span>{migrationWarning}</span>
            </div>
          )}

          {unmappedLegacySeats > 0 && !migrationWarning && (
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200/70 text-amber-900 text-[11px] font-medium flex items-center gap-2">
              <span className="material-symbols-outlined text-[15px] shrink-0">info</span>
              <span>
                {unmappedLegacySeats} earlier seat{unmappedLegacySeats === 1 ? ' was' : 's were'} reserved before seat selection was enabled. Max selectable: {maxSelectable}.
              </span>
            </div>
          )}

          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-3 text-[#3f4945]">
              <span className="animate-spin material-symbols-outlined text-3xl text-[#004d40]">
                progress_activity
              </span>
              <span className="text-sm font-semibold">Loading live bus layout...</span>
            </div>
          ) : (
            <BusSeatMap
              totalSeats={totalSeats}
              customLayout={customLayout}
              occupiedSeats={occupiedSeats}
              selectedSeats={selectedSeats}
              onToggleSeat={handleToggleSeat}
              disabled={submitting}
            />
          )}
        </div>

        {/* Sticky Footer Summary */}
        <div className="px-5 py-4 bg-white border-t border-[#bfc9c4]/30 shrink-0 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[#3f4945]">
                Selected Seats ({selectedSeats.length}/{targetSeats})
              </div>
              <div className="text-sm font-extrabold text-[#00342b] truncate">
                {selectedSeats.length > 0 ? formatSeatNumbers(selectedSeats) : 'None selected'}
              </div>
            </div>
            <div className="text-right shrink-0">
              <div className="text-[11px] font-semibold text-[#3f4945]">
                ₹{farePerSeat} × {selectedSeats.length}
              </div>
              <div className="text-xl font-extrabold text-[#00342b]">₹{totalFare}</div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {selectedSeats.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedSeats([])}
                disabled={submitting}
                className="px-3.5 py-3 rounded-xl border border-[#bfc9c4]/60 text-[#3f4945] text-sm font-bold hover:bg-gray-50 transition disabled:opacity-50"
              >
                Clear
              </button>
            )}
            <button
              type="button"
              disabled={submitting || loading || selectedSeats.length === 0}
              onClick={handleConfirmBooking}
              className="flex-1 bg-[#00affe] hover:bg-[#009ae0] text-white py-3 px-5 rounded-xl font-bold text-sm shadow-md hover:shadow-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              {submitting ? (
                <>
                  <span className="animate-spin material-symbols-outlined text-[18px]">
                    progress_activity
                  </span>
                  <span>Processing...</span>
                </>
              ) : (
                <>
                  <span className="material-symbols-outlined text-[18px]">
                    event_seat
                  </span>
                  <span>
                    {selectedSeats.length > 0
                      ? `Confirm ${selectedSeats.length} Seat${selectedSeats.length === 1 ? '' : 's'} • ₹${totalFare}`
                      : 'Select Seats to Continue'}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
