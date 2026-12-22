'use client'

import React, { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  CABIN_SEAT_MAX_COUNT,
  CabinConfig,
  CustomBusSeatLayout,
  CustomSeatRow,
  autoNumberCustomLayout,
  cascadeCustomLayoutFromCell,
  cascadeDeckFromCabin,
  defaultToCustomLayout,
  normalizeCustomSeatLayout,
  validateCustomSeatLayout,
} from '@/lib/busSeatLayout'
import BusSeatMap from '@/components/booking/BusSeatMap'
import { updateVehicleSeatLayout } from '@/app/operator/fleet/actions'

interface SeatLayoutEditorProps {
  vehicle: {
    id: string
    name: string
    registration_number?: string | null
    capacity_seats: number
    seat_layout?: unknown
  }
  onClose: () => void
  onSaved: () => void
}

function parseCellInput(raw: string): number | null {
  const digits = raw.replace(/[^0-9]/g, '')
  if (!digits) return null
  const num = parseInt(digits, 10)
  if (!Number.isInteger(num) || num < 1) return null
  return Math.min(num, 99)
}

export default function SeatLayoutEditor({
  vehicle,
  onClose,
  onSaved,
}: SeatLayoutEditorProps) {
  const [draft, setDraft] = useState<CustomBusSeatLayout>(() => {
    const initial =
      normalizeCustomSeatLayout(vehicle.seat_layout) ||
      defaultToCustomLayout(vehicle.capacity_seats || 30)
    return {
      ...initial,
      door_position: 'front_left',
      driver_position: 'front_right',
    }
  })
  const [cabinStartRaw, setCabinStartRaw] = useState<string>(() =>
    draft.cabin?.enabled ? String(draft.cabin.start_seat) : draft.cabin ? String(draft.cabin.start_seat) : '1'
  )
  const [cabinEndRaw, setCabinEndRaw] = useState<string>(() =>
    draft.cabin?.enabled ? String(draft.cabin.end_seat) : draft.cabin ? String(draft.cabin.end_seat) : '2'
  )
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)

  const validation = useMemo(() => validateCustomSeatLayout(draft), [draft])
  const duplicateSet = useMemo(
    () => new Set(validation.duplicateSeats),
    [validation.duplicateSeats]
  )

  const cabinEnabled = Boolean(draft.cabin?.enabled)
  const cabinRangeInvalid =
    cabinEnabled &&
    (!draft.cabin ||
      !Number.isInteger(draft.cabin.start_seat) ||
      !Number.isInteger(draft.cabin.end_seat) ||
      draft.cabin.start_seat < 1 ||
      draft.cabin.start_seat > CABIN_SEAT_MAX_COUNT ||
      draft.cabin.end_seat < draft.cabin.start_seat ||
      draft.cabin.end_seat > CABIN_SEAT_MAX_COUNT)

  const cabinSeatCount =
    draft.cabin?.enabled && !cabinRangeInvalid
      ? draft.cabin.end_seat - draft.cabin.start_seat + 1
      : 0

  const toggleCabin = () => {
    if (draft.cabin?.enabled) {
      setDraft({
        ...draft,
        door_position: 'front_left',
        driver_position: 'front_right',
        cabin: {
          enabled: false,
          start_seat: draft.cabin?.start_seat ?? 1,
          end_seat: draft.cabin?.end_seat ?? 2,
          door_position_relative: 'door_below_cabin',
        },
      })
      return
    }
    const nextStart =
      draft.cabin?.start_seat &&
      draft.cabin.start_seat >= 1 &&
      draft.cabin.start_seat <= CABIN_SEAT_MAX_COUNT
        ? draft.cabin.start_seat
        : 1
    const nextEnd =
      draft.cabin?.end_seat &&
      draft.cabin.end_seat >= nextStart &&
      draft.cabin.end_seat <= CABIN_SEAT_MAX_COUNT
        ? draft.cabin.end_seat
        : Math.min(nextStart + 1, CABIN_SEAT_MAX_COUNT)
    const nextCabin: CabinConfig = {
      enabled: true,
      start_seat: nextStart,
      end_seat: nextEnd,
      door_position_relative: 'door_below_cabin',
    }
    setCabinStartRaw(String(nextCabin.start_seat))
    setCabinEndRaw(String(nextCabin.end_seat))
    setDraft(cascadeDeckFromCabin(draft, nextCabin))
  }

  const updateCabinRange = (field: 'start_seat' | 'end_seat', raw: string) => {
    const digits = raw.replace(/[^0-9]/g, '').slice(0, 2)
    if (field === 'start_seat') {
      setCabinStartRaw(digits)
    } else {
      setCabinEndRaw(digits)
    }
    const parsed = digits ? parseInt(digits, 10) : 0
    const nextCabin: CabinConfig = {
      enabled: true,
      start_seat: draft.cabin?.start_seat ?? 1,
      end_seat: draft.cabin?.end_seat ?? 2,
      door_position_relative: 'door_below_cabin',
      [field]: parsed,
    }
    setDraft(cascadeDeckFromCabin(draft, nextCabin))
  }

  const handleAutoNumber = () => {
    const next = autoNumberCustomLayout(draft)
    if (next.cabin) {
      setCabinStartRaw(String(next.cabin.start_seat))
      setCabinEndRaw(String(next.cabin.end_seat))
    }
    setDraft(next)
  }

  const handleResetDefault = () => {
    const next = defaultToCustomLayout(vehicle.capacity_seats || 30)
    setCabinStartRaw('1')
    setCabinEndRaw('2')
    setDraft(next)
  }

  const updateCell = (rowIdx: number, cellIdx: number, raw: string) => {
    const val = parseCellInput(raw)
    setDraft((prev) => cascadeCustomLayoutFromCell(prev, rowIdx, cellIdx, val))
  }

  const addRow = (kind: 'standard' | 'last_row') => {
    setDraft((prev) => {
      if (prev.rows.length >= 20) {
        toast.warning('Maximum 20 rows allowed per bus layout.')
        return prev
      }
      const nextNum =
        validation.maxSeatNumber > 0 ? validation.maxSeatNumber + 1 : 1
      const newRow: CustomSeatRow =
        kind === 'standard'
          ? {
              kind: 'standard',
              cells: [nextNum, nextNum + 1, nextNum + 2, nextNum + 3],
            }
          : {
              kind: 'last_row',
              cells: [nextNum, nextNum + 1, nextNum + 2, nextNum + 3, nextNum + 4],
            }
      return { ...prev, rows: [...prev.rows, newRow] }
    })
  }

  const toggleRowKind = (rowIdx: number) => {
    setDraft((prev) => {
      const nextRows = prev.rows.map((row, idx): CustomSeatRow => {
        if (idx !== rowIdx) return row
        if (row.kind === 'standard') {
          return {
            kind: 'last_row',
            cells: [row.cells[0], row.cells[1], null, row.cells[2], row.cells[3]],
          }
        }
        return {
          kind: 'standard',
          cells: [
            row.cells[0] ?? null,
            row.cells[1] ?? null,
            row.cells[3] ?? row.cells[2] ?? null,
            row.cells[4] ?? null,
          ],
        }
      })
      return { ...prev, rows: nextRows }
    })
  }

  const moveRow = (rowIdx: number, delta: -1 | 1) => {
    setDraft((prev) => {
      const target = rowIdx + delta
      if (target < 0 || target >= prev.rows.length) return prev
      const nextRows = [...prev.rows]
      const temp = nextRows[rowIdx]
      nextRows[rowIdx] = nextRows[target]
      nextRows[target] = temp
      return { ...prev, rows: nextRows }
    })
  }

  const deleteRow = (rowIdx: number) => {
    setDraft((prev) => {
      if (prev.rows.length <= 1) {
        toast.warning('A bus layout must keep at least 1 row.')
        return prev
      }
      return {
        ...prev,
        rows: prev.rows.filter((_, idx) => idx !== rowIdx),
      }
    })
  }

  const handleSave = async () => {
    if (savingRef.current) return
    if (!validation.valid || !validation.layout) {
      toast.error(validation.error || 'Please fix the seat layout before saving.')
      return
    }

    savingRef.current = true
    setSaving(true)
    try {
      const res = await updateVehicleSeatLayout(vehicle.id, validation.layout)
      if (res.success) {
        toast.success(
          `Saved seat layout for ${vehicle.name} (${validation.seatCount} seats).`
        )
        onSaved()
      } else {
        toast.error(res.error || 'Failed to save seat layout.')
      }
    } catch {
      toast.error('Unexpected error while saving seat layout.')
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[130] bg-[#001712]/65 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="seat-editor-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose()
      }}
    >
      <div className="bg-white rounded-3xl shadow-2xl border border-white/60 w-full max-w-6xl max-h-[94vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-[#00342b] to-[#004d40] text-white flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2 id="seat-editor-title" className="text-lg sm:text-xl font-extrabold truncate flex items-center gap-2">
              <span className="material-symbols-outlined text-[#00affe]">event_seat</span>
              Edit Seat Layout — {vehicle.name}
            </h2>
            <p className="text-xs text-white/80 mt-0.5">
              {vehicle.registration_number || 'Bus'} • {validation.seatCount} active seat{validation.seatCount === 1 ? '' : 's'} placed • {draft.rows.length} row{draft.rows.length === 1 ? '' : 's'}
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close seat layout editor"
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition shrink-0 disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-[#f8fafb] grid grid-cols-1 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] gap-6">
          {/* Left Column: Structured Tables */}
          <div className="space-y-5">
            {/* Table 1: Cabin Seats */}
            <div className="bg-white rounded-2xl border border-[#bfc9c4]/40 overflow-hidden shadow-sm">
              <div className="px-4 py-3 bg-[#f2f4f5] border-b border-[#bfc9c4]/30 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#00342b]">
                  1. Cabin Seats (Separate: C1, C2, ...)
                </h3>
              </div>
              <div className="p-4 space-y-2.5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={toggleCabin}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition flex items-center gap-1.5 ${
                      cabinEnabled
                        ? 'bg-[#004d40] text-white border-[#004d40]'
                        : 'bg-white text-[#3f4945] border-[#bfc9c4]/70 hover:bg-gray-50'
                    }`}
                  >
                    <span className="material-symbols-outlined text-[15px]">
                      {cabinEnabled ? 'check_box' : 'check_box_outline_blank'}
                    </span>
                    {cabinEnabled ? 'Cabin Enabled' : 'Add Cabin Seats'}
                  </button>
                  {cabinEnabled && (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="font-semibold text-[#3f4945]">Seats</span>
                      <div className="inline-flex items-center rounded-lg border overflow-hidden border-[#004d40]/40 bg-[#f0f9f6]">
                        <span className="pl-2 pr-0.5 text-xs font-extrabold text-[#004d40] select-none">C</span>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={2}
                          value={cabinStartRaw}
                          onChange={(e) => updateCabinRange('start_seat', e.target.value)}
                          aria-label="Cabin start seat number (C-series)"
                          placeholder="1"
                          className={`w-9 h-8 text-center font-bold text-xs tabular-nums outline-none bg-transparent transition ${
                            cabinRangeInvalid ? 'text-red-800 bg-red-50' : 'text-[#00342b]'
                          }`}
                        />
                      </div>
                      <span className="font-bold text-[#3f4945]">to</span>
                      <div className="inline-flex items-center rounded-lg border overflow-hidden border-[#004d40]/40 bg-[#f0f9f6]">
                        <span className="pl-2 pr-0.5 text-xs font-extrabold text-[#004d40] select-none">C</span>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={2}
                          value={cabinEndRaw}
                          onChange={(e) => updateCabinRange('end_seat', e.target.value)}
                          aria-label="Cabin end seat number (C-series)"
                          placeholder="2"
                          className={`w-9 h-8 text-center font-bold text-xs tabular-nums outline-none bg-transparent transition ${
                            cabinRangeInvalid ? 'text-red-800 bg-red-50' : 'text-[#00342b]'
                          }`}
                        />
                      </div>
                      {cabinSeatCount > 0 && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#e2f1ec] text-[#004d40]">
                          {draft.cabin!.start_seat === draft.cabin!.end_seat
                            ? `C${draft.cabin!.start_seat}`
                            : `C${draft.cabin!.start_seat}–C${draft.cabin!.end_seat}`}{' '}
                          ({cabinSeatCount} seat{cabinSeatCount === 1 ? '' : 's'})
                        </span>
                      )}
                    </div>
                  )}
                </div>
                {cabinEnabled && (
                  <p className="text-[11px] text-[#3f4945]">
                    Cabin seats are numbered separately (C1–C{CABIN_SEAT_MAX_COUNT}) and do not shift deck seat numbers (1, 2, ...).
                  </p>
                )}
              </div>
            </div>

            {/* Validation Banner */}
            {!validation.valid && validation.error && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-bold flex items-start gap-2"
              >
                <span className="material-symbols-outlined text-[16px] shrink-0 mt-0.5">
                  error
                </span>
                <span>{validation.error}</span>
              </div>
            )}

            {/* Table 2: Row-by-Row Seat Arrangement */}
            <div className="bg-white rounded-2xl border border-[#bfc9c4]/40 overflow-hidden shadow-sm">
              <div className="px-4 py-3 bg-[#f2f4f5] border-b border-[#bfc9c4]/30 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#00342b]">
                  2. Row-by-Row Seat Arrangement (Auto-Continues, Blank = Gap)
                </h3>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleAutoNumber}
                    className="px-2.5 py-1 rounded-lg bg-white border border-[#bfc9c4]/60 text-[#00342b] text-[11px] font-bold hover:bg-gray-50 transition"
                  >
                    Auto-Number 1..N
                  </button>
                  <button
                    type="button"
                    onClick={handleResetDefault}
                    className="px-2.5 py-1 rounded-lg bg-white border border-[#bfc9c4]/60 text-[#3f4945] text-[11px] font-bold hover:bg-gray-50 transition"
                  >
                    Reset Default
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-[#f8fafb] text-[10px] uppercase tracking-wider text-[#3f4945] border-b border-[#bfc9c4]/30">
                      <th className="py-2 px-3 text-left font-bold w-12">Row</th>
                      <th className="py-2 px-2 text-left font-bold w-24">Layout</th>
                      <th className="py-2 px-1 text-center font-bold">Col 1</th>
                      <th className="py-2 px-1 text-center font-bold">Col 2</th>
                      <th className="py-2 px-1 text-center font-bold">Aisle / Col 3</th>
                      <th className="py-2 px-1 text-center font-bold">Col 4</th>
                      <th className="py-2 px-1 text-center font-bold">Col 5</th>
                      <th className="py-2 px-2 text-right font-bold w-24">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#bfc9c4]/20">
                    {draft.rows.map((row, rowIdx) => {
                      const renderCellInput = (val: number | null, cellIdx: number) => {
                        const isDup = val !== null && duplicateSet.has(val)
                        return (
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={2}
                            value={val === null ? '' : String(val)}
                            placeholder="—"
                            onChange={(e) => updateCell(rowIdx, cellIdx, e.target.value)}
                            aria-label={`Row ${rowIdx + 1} Seat ${cellIdx + 1}`}
                            className={`w-11 h-9 mx-auto block text-center rounded-lg border font-bold text-xs tabular-nums outline-none transition ${
                              isDup
                                ? 'border-red-500 bg-red-50 text-red-800 ring-1 ring-red-400'
                                : val !== null
                                ? 'border-[#004d40]/40 bg-[#f0f9f6] text-[#00342b] focus:border-[#00affe] focus:ring-2 focus:ring-[#00affe]/30'
                                : 'border-dashed border-gray-300 bg-white text-gray-400 focus:border-[#00affe]'
                            }`}
                          />
                        )
                      }

                      return (
                        <tr key={`edit-row-${rowIdx}`} className="hover:bg-[#f8fafb]/70">
                          <td className="py-2 px-3 font-extrabold text-[#00342b]">
                            R{rowIdx + 1}
                          </td>
                          <td className="py-2 px-2">
                            <button
                              type="button"
                              onClick={() => toggleRowKind(rowIdx)}
                              className="px-2 py-1 rounded-md text-[10px] font-bold border border-[#bfc9c4]/60 bg-white hover:bg-gray-50 text-[#00342b] whitespace-nowrap"
                              title="Switch between 2x2 and 5-seat bench row"
                            >
                              {row.kind === 'last_row' ? '5 Bench' : '2×2'}
                            </button>
                          </td>

                          {row.kind === 'last_row' ? (
                            <>
                              <td className="py-2 px-1">{renderCellInput(row.cells[0] ?? null, 0)}</td>
                              <td className="py-2 px-1">{renderCellInput(row.cells[1] ?? null, 1)}</td>
                              <td className="py-2 px-1">{renderCellInput(row.cells[2] ?? null, 2)}</td>
                              <td className="py-2 px-1">{renderCellInput(row.cells[3] ?? null, 3)}</td>
                              <td className="py-2 px-1">{renderCellInput(row.cells[4] ?? null, 4)}</td>
                            </>
                          ) : (
                            <>
                              <td className="py-2 px-1">{renderCellInput(row.cells[0], 0)}</td>
                              <td className="py-2 px-1">{renderCellInput(row.cells[1], 1)}</td>
                              <td className="py-2 px-1 text-center text-[10px] font-bold text-gray-400 select-none">
                                AISLE
                              </td>
                              <td className="py-2 px-1">{renderCellInput(row.cells[2], 2)}</td>
                              <td className="py-2 px-1">{renderCellInput(row.cells[3], 3)}</td>
                            </>
                          )}

                          <td className="py-2 px-2">
                            <div className="flex items-center justify-end gap-0.5">
                              <button
                                type="button"
                                disabled={rowIdx === 0}
                                onClick={() => moveRow(rowIdx, -1)}
                                title="Move row up"
                                className="p-1 rounded hover:bg-gray-100 text-[#3f4945] disabled:opacity-30"
                              >
                                <span className="material-symbols-outlined text-[15px] block">
                                  arrow_upward
                                </span>
                              </button>
                              <button
                                type="button"
                                disabled={rowIdx === draft.rows.length - 1}
                                onClick={() => moveRow(rowIdx, 1)}
                                title="Move row down"
                                className="p-1 rounded hover:bg-gray-100 text-[#3f4945] disabled:opacity-30"
                              >
                                <span className="material-symbols-outlined text-[15px] block">
                                  arrow_downward
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteRow(rowIdx)}
                                title="Delete row"
                                className="p-1 rounded hover:bg-red-50 text-red-600"
                              >
                                <span className="material-symbols-outlined text-[15px] block">
                                  delete
                                </span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              <div className="px-4 py-3 bg-[#f8fafb] border-t border-[#bfc9c4]/30 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => addRow('standard')}
                  className="px-3 py-1.5 rounded-xl bg-white border border-[#004d40]/30 text-[#00342b] text-xs font-bold hover:bg-[#e2f1ec] transition flex items-center gap-1"
                >
                  <span className="material-symbols-outlined text-[15px]">add</span>
                  Add 2×2 Row
                </button>
                <button
                  type="button"
                  onClick={() => addRow('last_row')}
                  className="px-3 py-1.5 rounded-xl bg-white border border-[#004d40]/30 text-[#00342b] text-xs font-bold hover:bg-[#e2f1ec] transition flex items-center gap-1"
                >
                  <span className="material-symbols-outlined text-[15px]">add</span>
                  Add 5-Seat Bench Row
                </button>
              </div>
            </div>
          </div>

          {/* Right Column: Live Preview */}
          <div className="bg-white rounded-2xl border border-[#bfc9c4]/40 p-4 sm:p-5 shadow-sm flex flex-col items-center">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#00342b] mb-3 self-start">
              Live Passenger Preview
            </h3>
            {validation.valid && validation.layout ? (
              <BusSeatMap
                totalSeats={validation.seatCount}
                customLayout={validation.layout}
                occupiedSeats={[]}
                selectedSeats={[]}
                onToggleSeat={() => {}}
                disabled
              />
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-center text-xs text-red-700 bg-red-50/50 rounded-2xl border border-red-200 p-6 w-full">
                <span className="material-symbols-outlined text-3xl mb-2">warning</span>
                <p className="font-bold">Fix the highlighted error(s) to preview this layout.</p>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-white border-t border-[#bfc9c4]/30 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-xs font-semibold text-[#3f4945]">
            Total seats: <strong className="text-[#00342b]">{validation.seatCount}</strong>
            {validation.seatCount !== vehicle.capacity_seats && (
              <span className="ml-2 text-amber-700 font-bold">
                (Capacity will update from {vehicle.capacity_seats} → {validation.seatCount})
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-[#bfc9c4]/60 text-[#3f4945] text-sm font-bold hover:bg-gray-50 transition disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving || !validation.valid}
              onClick={handleSave}
              className="bg-[#00342b] hover:bg-[#065043] text-white px-6 py-2.5 rounded-xl text-sm font-bold shadow-md transition disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-2"
            >
              {saving ? (
                <>
                  <span className="material-symbols-outlined animate-spin text-[18px]">
                    progress_activity
                  </span>
                  Processing...
                </>
              ) : (
                <>
                  <span className="material-symbols-outlined text-[18px]">save</span>
                  Save Seat Layout
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
