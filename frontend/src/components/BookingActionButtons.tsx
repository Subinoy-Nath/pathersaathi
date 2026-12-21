'use client'

import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import { updateBookingStatus } from '@/app/operator/actions'
import { toast } from 'sonner'

type BookingActionButtonsProps = {
  bookingId: string
  currentStatus: string
  customerPhone?: string
  bookingReference?: string
  isPastDate?: boolean
}

type ActionStatus = 'approved' | 'rejected' | 'cancelled'

const ACTION_LABELS: Record<ActionStatus, string> = {
  approved: 'Approving Booking...',
  rejected: 'Rejecting Booking...',
  cancelled: 'Cancelling Booking...',
}

export default function BookingActionButtons({ bookingId, currentStatus, customerPhone, bookingReference, isPastDate = false }: BookingActionButtonsProps) {
  const router = useRouter()
  const [processingStatus, setProcessingStatus] = useState<ActionStatus | null>(null)
  const [showCancelForm, setShowCancelForm] = useState(false)
  const [cancelReason, setCancelReason] = useState('')
  const [rejectReason, setRejectReason] = useState('')
  const [showRejectInput, setShowRejectInput] = useState(false)
  const inFlightRef = useRef(false)

  const isBusy = processingStatus !== null

  const handleAction = async (status: ActionStatus, reason?: string) => {
    if (inFlightRef.current) return
    inFlightRef.current = true
    setProcessingStatus(status)
    try {
      const result = await updateBookingStatus(bookingId, status, reason)
      if (result.error) {
        toast.error(result.error)
      } else {
        toast.success(`Booking ${status} successfully`)
        setShowCancelForm(false)
        setShowRejectInput(false)
        setCancelReason('')
        setRejectReason('')
        router.refresh()

        // Trigger WhatsApp confirmation if approved and phone exists
        if (status === 'approved' && customerPhone) {
          const cleanPhone = customerPhone.replace(/\D/g, '')
          const finalPhone = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone
          const message = encodeURIComponent(
            `Hello! Your booking with Pather Saathi (Ref: ${bookingReference || bookingId}) has been CONFIRMED. Thank you for choosing us for your journey!`
          )
          window.open(`https://wa.me/${finalPhone}?text=${message}`, '_blank')
        }
      }
    } catch {
      toast.error('Something went wrong while updating the booking. Please try again.')
    } finally {
      inFlightRef.current = false
      setProcessingStatus(null)
    }
  }

  const loadingOverlay =
    processingStatus && typeof document !== 'undefined'
      ? createPortal(
          <div
            role="status"
            aria-live="polite"
            data-testid="operator-action-loading-overlay"
            className="fixed inset-0 z-[160] bg-[#001712]/55 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <div className="bg-white rounded-3xl shadow-2xl border border-white/70 px-8 py-7 max-w-sm w-full text-center flex flex-col items-center gap-3">
              <div className="w-12 h-12 rounded-full border-4 border-[#006493]/20 border-t-[#00affe] animate-spin" />
              <h3 className="text-lg font-extrabold text-[#00342b]">
                {ACTION_LABELS[processingStatus]}
              </h3>
              <p className="text-xs text-[#3f4945] leading-relaxed">
                Please wait while we update booking{' '}
                {bookingReference ? <strong>{bookingReference}</strong> : 'status'}. Do not click again or refresh the page.
              </p>
            </div>
          </div>,
          document.body
        )
      : null

  // Pending bookings: Approve / Reject
  if (currentStatus === 'pending') {
    return (
      <>
        {loadingOverlay}
        <div className="flex flex-col gap-2 mt-2">
          <button
            type="button"
            onClick={() => handleAction('approved')}
            disabled={isBusy}
            className="w-full text-xs font-semibold px-2 py-1 bg-green-50 text-green-700 hover:bg-green-100 border border-green-200 rounded transition disabled:opacity-50 flex items-center justify-center gap-1"
          >
            {processingStatus === 'approved' ? (
              <>
                <span className="material-symbols-outlined animate-spin text-[14px]">progress_activity</span>
                Processing...
              </>
            ) : 'Approve'}
          </button>

          {!showRejectInput ? (
            <button
              type="button"
              onClick={() => setShowRejectInput(true)}
              disabled={isBusy}
              className="w-full text-xs font-semibold px-2 py-1 bg-red-50 text-red-700 hover:bg-red-100 border border-red-200 rounded transition disabled:opacity-50"
            >
              Reject
            </button>
          ) : (
            <div className="flex flex-col gap-1">
              <input
                type="text"
                placeholder="Reason for rejection (optional)"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                disabled={isBusy}
                className="w-full text-xs px-2 py-1 border border-red-200 rounded focus:outline-none focus:ring-1 focus:ring-red-300"
              />
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => handleAction('rejected', rejectReason || undefined)}
                  disabled={isBusy}
                  className="flex-1 text-xs font-semibold px-2 py-1 bg-red-600 text-white hover:bg-red-700 rounded transition disabled:opacity-50 flex items-center justify-center gap-1"
                >
                  {processingStatus === 'rejected' ? (
                    <>
                      <span className="material-symbols-outlined animate-spin text-[14px]">progress_activity</span>
                      Processing...
                    </>
                  ) : 'Confirm Reject'}
                </button>
                <button
                  type="button"
                  onClick={() => { setShowRejectInput(false); setRejectReason('') }}
                  disabled={isBusy}
                  className="text-xs px-2 py-1 text-gray-500 hover:text-gray-700 transition"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      </>
    )
  }

  // Approved bookings: Cancel with mandatory reason (hidden once travel date has passed)
  if (currentStatus === 'approved' && !isPastDate) {
    return (
      <>
        {loadingOverlay}
        <div className="flex flex-col gap-2 mt-2">
          {!showCancelForm ? (
            <button
              type="button"
              onClick={() => setShowCancelForm(true)}
              disabled={isBusy}
              className="w-full text-xs font-semibold px-2 py-1 bg-orange-50 text-orange-700 hover:bg-orange-100 border border-orange-200 rounded transition disabled:opacity-50"
            >
              Cancel Booking
            </button>
          ) : (
            <div className="flex flex-col gap-1 p-2 bg-orange-50 border border-orange-200 rounded">
              <label className="text-xs font-semibold text-orange-800">
                Cancellation reason (required):
              </label>
              <input
                type="text"
                placeholder="e.g., Vehicle breakdown, Route cancelled"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                disabled={isBusy}
                className="w-full text-xs px-2 py-1 border border-orange-300 rounded focus:outline-none focus:ring-1 focus:ring-orange-400"
              />
              <div className="flex gap-1 mt-1">
                <button
                  type="button"
                  onClick={() => handleAction('cancelled', cancelReason)}
                  disabled={isBusy || cancelReason.trim().length < 3}
                  className="flex-1 text-xs font-semibold px-2 py-1 bg-orange-600 text-white hover:bg-orange-700 rounded transition disabled:opacity-50 flex items-center justify-center gap-1"
                >
                  {processingStatus === 'cancelled' ? (
                    <>
                      <span className="material-symbols-outlined animate-spin text-[14px]">progress_activity</span>
                      Processing...
                    </>
                  ) : 'Confirm Cancel'}
                </button>
                <button
                  type="button"
                  onClick={() => { setShowCancelForm(false); setCancelReason('') }}
                  disabled={isBusy}
                  className="text-xs px-2 py-1 text-gray-500 hover:text-gray-700 transition"
                >
                  Back
                </button>
              </div>
            </div>
          )}
        </div>
      </>
    )
  }

  return null
}
