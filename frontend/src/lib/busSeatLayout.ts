export type CabinSide = 'front_left' | 'front_right'
export type DoorCabinOrder = 'door_above_cabin' | 'door_below_cabin'

export const CABIN_SEAT_ID_BASE = 100
export const CABIN_SEAT_MAX_COUNT = 10

export function isCabinSeatId(seatId: number): boolean {
  return (
    Number.isInteger(seatId) &&
    seatId >= CABIN_SEAT_ID_BASE + 1 &&
    seatId <= CABIN_SEAT_ID_BASE + CABIN_SEAT_MAX_COUNT
  )
}

export function toCabinSeatId(cabinNumber: number): number {
  return CABIN_SEAT_ID_BASE + cabinNumber
}

export function fromCabinSeatId(seatId: number): number {
  return seatId - CABIN_SEAT_ID_BASE
}

/**
 * Formats an internal numeric seat ID for user-facing display:
 * - Cabin seat IDs (101..110) -> "C1".."C10"
 * - Deck seat IDs (1..99) -> "1".."99"
 */
export function formatSeatLabel(seatId: number): string {
  if (isCabinSeatId(seatId)) {
    return `C${fromCabinSeatId(seatId)}`
  }
  return String(seatId)
}

/**
 * Sorts seat IDs with cabin seats first (C1, C2, ...), followed by deck seats (1, 2, ...).
 */
export function compareSeatIds(a: number, b: number): number {
  const aCabin = isCabinSeatId(a)
  const bCabin = isCabinSeatId(b)
  if (aCabin && !bCabin) return -1
  if (!aCabin && bCabin) return 1
  return a - b
}

export interface CabinConfig {
  enabled: boolean
  /** Separate cabin seat start number (1 = C1, 2 = C2, ..., 10 = C10). */
  start_seat: number
  /** Separate cabin seat end number (1 = C1, 2 = C2, ..., 10 = C10). */
  end_seat: number
  door_position_relative: DoorCabinOrder
}

export interface BusSeatCabin {
  /** Internal booking IDs (101..110 corresponding to C1..C10). */
  seats: number[]
  /** Display start number (1 = C1). */
  startSeat: number
  /** Display end number (e.g. 2 = C2). */
  endSeat: number
  doorOrder: DoorCabinOrder
}

export type BusSeatRow =
  | {
      kind: 'remainder' | 'standard'
      rowIndex: number
      left: [number | null, number | null]
      right: [number | null, number | null]
    }
  | {
      kind: 'last_row'
      rowIndex: number
      seats: Array<number | null>
    }

export interface BusSeatLayout {
  totalSeats: number
  doorPosition: CabinSide
  driverPosition: CabinSide
  cabin?: BusSeatCabin | null
  rows: BusSeatRow[]
  remainderCount: number
  standardRowCount: number
  lastRowCount: number
}

export type CustomSeatRow =
  | {
      kind: 'standard'
      cells: [number | null, number | null, number | null, number | null]
    }
  | {
      kind: 'last_row'
      cells: Array<number | null>
    }

export interface CustomBusSeatLayout {
  version: 1
  door_position: CabinSide
  driver_position: CabinSide
  cabin?: CabinConfig
  rows: CustomSeatRow[]
}

/**
 * Generates a deterministic bus seat layout using positive integers only (1..totalSeats),
 * excluding the driver seat:
 * - Last row always has 5 seats (for buses with > 5 seats)
 * - Main rows are strictly 2x2 with a central aisle
 * - Any remainder (1..3 seats when (totalSeats - 5) % 4 !== 0) is placed in Row 1
 *   right behind the front door / driver cabin.
 */
export function generateBusSeatLayout(totalSeats: number): BusSeatLayout {
  if (!Number.isInteger(totalSeats) || totalSeats < 1) {
    throw new Error('totalSeats must be a positive integer')
  }

  const rows: BusSeatRow[] = []
  let nextSeat = 1

  if (totalSeats <= 5) {
    const seats: number[] = []
    for (let i = 0; i < totalSeats; i++) {
      seats.push(nextSeat++)
    }
    rows.push({ kind: 'last_row', rowIndex: 1, seats })
    return {
      totalSeats,
      doorPosition: 'front_left',
      driverPosition: 'front_right',
      rows,
      remainderCount: 0,
      standardRowCount: 0,
      lastRowCount: totalSeats,
    }
  }

  const lastRowCount = 5
  const frontSeats = totalSeats - lastRowCount
  const standardRowCount = Math.floor(frontSeats / 4)
  const remainderCount = frontSeats % 4
  let rowIndex = 1

  if (remainderCount > 0) {
    let left: [number | null, number | null] = [null, null]
    let right: [number | null, number | null] = [null, null]

    if (remainderCount === 1) {
      right = [null, nextSeat++]
    } else if (remainderCount === 2) {
      right = [nextSeat++, nextSeat++]
    } else if (remainderCount === 3) {
      left = [null, nextSeat++]
      right = [nextSeat++, nextSeat++]
    }

    rows.push({ kind: 'remainder', rowIndex: rowIndex++, left, right })
  }

  for (let r = 0; r < standardRowCount; r++) {
    rows.push({
      kind: 'standard',
      rowIndex: rowIndex++,
      left: [nextSeat++, nextSeat++],
      right: [nextSeat++, nextSeat++],
    })
  }

  const lastSeats: number[] = []
  for (let i = 0; i < lastRowCount; i++) {
    lastSeats.push(nextSeat++)
  }
  rows.push({ kind: 'last_row', rowIndex, seats: lastSeats })

  return {
    totalSeats,
    doorPosition: 'front_left',
    driverPosition: 'front_right',
    rows,
    remainderCount,
    standardRowCount,
    lastRowCount,
  }
}

/**
 * Converts a default seat capacity into an editable CustomBusSeatLayout table.
 */
export function defaultToCustomLayout(totalSeats: number): CustomBusSeatLayout {
  const safeTotal = Number.isInteger(totalSeats) && totalSeats >= 1 ? totalSeats : 30
  const base = generateBusSeatLayout(safeTotal)
  return {
    version: 1,
    door_position: base.doorPosition,
    driver_position: base.driverPosition,
    rows: base.rows.map((row) =>
      row.kind === 'last_row'
        ? {
            kind: 'last_row' as const,
            cells: [...row.seats],
          }
        : {
            kind: 'standard' as const,
            cells: [row.left[0], row.left[1], row.right[0], row.right[1]],
          }
    ),
  }
}

/**
 * Validates a CustomBusSeatLayout payload from client or database JSONB.
 * Cabin seats (C1..C10) are validated separately from deck seats (1..99),
 * so cabin C1, C2 and deck 1, 2 never collide.
 */
export function validateCustomSeatLayout(raw: unknown): {
  valid: boolean
  layout?: CustomBusSeatLayout
  seatCount: number
  maxSeatNumber: number
  duplicateSeats: number[]
  error?: string
} {
  if (!raw || typeof raw !== 'object') {
    return {
      valid: false,
      seatCount: 0,
      maxSeatNumber: 0,
      duplicateSeats: [],
      error: 'Invalid seat layout data.',
    }
  }

  const obj = raw as Record<string, unknown>
  const doorPos = obj.door_position
  const driverPos = obj.driver_position

  if (doorPos !== 'front_left' && doorPos !== 'front_right') {
    return {
      valid: false,
      seatCount: 0,
      maxSeatNumber: 0,
      duplicateSeats: [],
      error: 'Door position must be front left or front right.',
    }
  }
  if (driverPos !== 'front_left' && driverPos !== 'front_right') {
    return {
      valid: false,
      seatCount: 0,
      maxSeatNumber: 0,
      duplicateSeats: [],
      error: 'Driver seat position must be front left or front right.',
    }
  }
  if (doorPos === driverPos) {
    return {
      valid: false,
      seatCount: 0,
      maxSeatNumber: 0,
      duplicateSeats: [],
      error: 'Door and driver seat must be on opposite sides.',
    }
  }

  if (!Array.isArray(obj.rows) || obj.rows.length < 1 || obj.rows.length > 20) {
    return {
      valid: false,
      seatCount: 0,
      maxSeatNumber: 0,
      duplicateSeats: [],
      error: 'Layout must have between 1 and 20 rows.',
    }
  }

  const seenDeck = new Set<number>()
  const duplicates = new Set<number>()
  let seatCount = 0
  let maxSeatNumber = 0
  const cleanRows: CustomSeatRow[] = []
  let cleanCabin: CabinConfig | undefined

  if (obj.cabin !== undefined && obj.cabin !== null) {
    if (typeof obj.cabin !== 'object') {
      return {
        valid: false,
        seatCount: 0,
        maxSeatNumber: 0,
        duplicateSeats: [],
        error: 'Cabin configuration has an invalid format.',
      }
    }

    const c = obj.cabin as Record<string, unknown>
    const enabled = Boolean(c.enabled)
    const doorRel = c.door_position_relative ?? 'door_below_cabin'
    if (doorRel !== 'door_above_cabin' && doorRel !== 'door_below_cabin') {
      return {
        valid: false,
        seatCount: 0,
        maxSeatNumber: 0,
        duplicateSeats: [],
        error: 'Door position relative to cabin must be above or below.',
      }
    }

    const startSeat = c.start_seat
    const endSeat = c.end_seat

    if (enabled) {
      if (
        typeof startSeat !== 'number' ||
        !Number.isInteger(startSeat) ||
        startSeat < 1 ||
        startSeat > CABIN_SEAT_MAX_COUNT ||
        typeof endSeat !== 'number' ||
        !Number.isInteger(endSeat) ||
        endSeat < 1 ||
        endSeat > CABIN_SEAT_MAX_COUNT
      ) {
        return {
          valid: false,
          seatCount: 0,
          maxSeatNumber: 0,
          duplicateSeats: [],
          error: `Cabin seat range must be between C1 and C${CABIN_SEAT_MAX_COUNT}.`,
        }
      }
      if (endSeat < startSeat) {
        return {
          valid: false,
          seatCount: 0,
          maxSeatNumber: 0,
          duplicateSeats: [],
          error: 'Cabin end seat must be greater than or equal to start seat.',
        }
      }

      seatCount += endSeat - startSeat + 1

      cleanCabin = {
        enabled: true,
        start_seat: startSeat,
        end_seat: endSeat,
        door_position_relative: 'door_below_cabin',
      }
    } else {
      const safeStart =
        typeof startSeat === 'number' &&
        Number.isInteger(startSeat) &&
        startSeat >= 1 &&
        startSeat <= CABIN_SEAT_MAX_COUNT
          ? startSeat
          : 1
      const safeEnd =
        typeof endSeat === 'number' &&
        Number.isInteger(endSeat) &&
        endSeat >= safeStart &&
        endSeat <= CABIN_SEAT_MAX_COUNT
          ? endSeat
          : safeStart
      cleanCabin = {
        enabled: false,
        start_seat: safeStart,
        end_seat: safeEnd,
        door_position_relative: 'door_below_cabin',
      }
    }
  }

  for (let i = 0; i < obj.rows.length; i++) {
    const r = obj.rows[i] as Record<string, unknown>
    if (!r || (r.kind !== 'standard' && r.kind !== 'last_row') || !Array.isArray(r.cells)) {
      return {
        valid: false,
        seatCount: 0,
        maxSeatNumber: 0,
        duplicateSeats: [],
        error: `Row ${i + 1} has an invalid format.`,
      }
    }

    const expectedLen = r.kind === 'standard' ? 4 : 5
    if (
      r.cells.length < 1 ||
      r.cells.length > expectedLen ||
      (r.kind === 'standard' && r.cells.length !== 4)
    ) {
      return {
        valid: false,
        seatCount: 0,
        maxSeatNumber: 0,
        duplicateSeats: [],
        error:
          r.kind === 'standard'
            ? `Row ${i + 1} (2x2) must have exactly 4 cells.`
            : `Row ${i + 1} (bench) can have between 1 and 5 seats.`,
      }
    }

    const cleanCells: Array<number | null> = []
    for (const rawCell of r.cells) {
      if (rawCell === null || rawCell === undefined || rawCell === '') {
        cleanCells.push(null)
        continue
      }
      if (typeof rawCell !== 'number' || !Number.isInteger(rawCell) || rawCell < 1 || rawCell > 99) {
        return {
          valid: false,
          seatCount: 0,
          maxSeatNumber: 0,
          duplicateSeats: [],
          error: `Row ${i + 1} contains an invalid seat number. Use positive integers (1–99) only.`,
        }
      }
      if (seenDeck.has(rawCell)) {
        duplicates.add(rawCell)
      } else {
        seenDeck.add(rawCell)
      }
      seatCount++
      if (rawCell > maxSeatNumber) maxSeatNumber = rawCell
      cleanCells.push(rawCell)
    }

    if (r.kind === 'standard') {
      cleanRows.push({
        kind: 'standard',
        cells: [cleanCells[0], cleanCells[1], cleanCells[2], cleanCells[3]],
      })
    } else {
      cleanRows.push({
        kind: 'last_row',
        cells: cleanCells,
      })
    }
  }

  if (duplicates.size > 0) {
    const duplicateSeats = Array.from(duplicates).sort((a, b) => a - b)
    return {
      valid: false,
      seatCount,
      maxSeatNumber,
      duplicateSeats,
      error: `Duplicate deck seat number${duplicateSeats.length === 1 ? '' : 's'}: ${duplicateSeats.join(', ')}. Every deck seat must have a unique integer.`,
    }
  }

  if (seatCount < 1 || seatCount > 80) {
    return {
      valid: false,
      seatCount,
      maxSeatNumber,
      duplicateSeats: [],
      error: 'A bus layout must contain between 1 and 80 seats.',
    }
  }

  return {
    valid: true,
    seatCount,
    maxSeatNumber,
    duplicateSeats: [],
    layout: {
      version: 1,
      door_position: 'front_left',
      driver_position: 'front_right',
      ...(cleanCabin ? { cabin: cleanCabin } : {}),
      rows: cleanRows,
    },
  }
}

/**
 * Safely normalizes a database JSONB column into a CustomBusSeatLayout or null.
 */
export function normalizeCustomSeatLayout(raw: unknown): CustomBusSeatLayout | null {
  if (!raw) return null
  const res = validateCustomSeatLayout(raw)
  return res.valid && res.layout ? res.layout : null
}

/**
 * Expands an enabled CabinConfig into its internal booking seat IDs (101..110 for C1..C10).
 */
export function getCabinSeatNumbers(cabin?: CabinConfig | null): number[] {
  if (!cabin || !cabin.enabled) return []
  const seats: number[] = []
  for (let s = cabin.start_seat; s <= cabin.end_seat; s++) {
    seats.push(toCabinSeatId(s))
  }
  return seats
}

/**
 * Converts a validated CustomBusSeatLayout into a renderable BusSeatLayout.
 * Driver position is always fixed at Front Right; Door + Cabin sit on Front Left.
 */
export function customToBusSeatLayout(custom: CustomBusSeatLayout): BusSeatLayout {
  let totalSeats = 0
  let standardRowCount = 0
  let lastRowCount = 0
  let cabin: BusSeatCabin | null = null

  if (custom.cabin?.enabled) {
    const seats = getCabinSeatNumbers(custom.cabin)
    totalSeats += seats.length
    cabin = {
      seats,
      startSeat: custom.cabin.start_seat,
      endSeat: custom.cabin.end_seat,
      doorOrder: 'door_below_cabin',
    }
  }

  const rows: BusSeatRow[] = custom.rows.map((row, idx) => {
    if (row.kind === 'last_row') {
      const filled = row.cells.filter((c) => c !== null).length
      lastRowCount += filled
      totalSeats += filled
      return {
        kind: 'last_row',
        rowIndex: idx + 1,
        seats: row.cells,
      }
    }

    const rowFilled = row.cells.filter((c) => c !== null).length
    totalSeats += rowFilled
    standardRowCount++
    return {
      kind: rowFilled < 4 ? 'remainder' : 'standard',
      rowIndex: idx + 1,
      left: [row.cells[0], row.cells[1]],
      right: [row.cells[2], row.cells[3]],
    }
  })

  return {
    totalSeats,
    doorPosition: 'front_left',
    driverPosition: 'front_right',
    cabin,
    rows,
    remainderCount: 0,
    standardRowCount,
    lastRowCount,
  }
}

/**
 * Re-numbers cabin seats separately starting at C1 (1..count) and
 * deck rows separately starting at 1..M.
 */
export function autoNumberCustomLayout(custom: CustomBusSeatLayout): CustomBusSeatLayout {
  let nextDeck = 1
  let nextCabin: CabinConfig | undefined = custom.cabin
  if (custom.cabin?.enabled) {
    const rawCount = custom.cabin.end_seat - custom.cabin.start_seat + 1
    const count = Math.max(1, Math.min(CABIN_SEAT_MAX_COUNT, Number.isFinite(rawCount) ? rawCount : 1))
    nextCabin = {
      ...custom.cabin,
      start_seat: 1,
      end_seat: count,
      door_position_relative: 'door_below_cabin',
    }
  }

  return {
    ...custom,
    door_position: 'front_left',
    driver_position: 'front_right',
    ...(nextCabin ? { cabin: nextCabin } : {}),
    rows: custom.rows.map((row) => {
      if (row.kind === 'standard') {
        const mapped = row.cells.map((c) => (c !== null ? nextDeck++ : null)) as [
          number | null,
          number | null,
          number | null,
          number | null,
        ]
        return { kind: 'standard', cells: mapped }
      }
      return {
        kind: 'last_row',
        cells: row.cells.map((c) => (c !== null ? nextDeck++ : null)),
      }
    }),
  }
}

/**
 * Updates a single deck cell and auto-updates all subsequent occupied (non-null)
 * cells in continuation (preserving blank gap cells).
 */
export function cascadeCustomLayoutFromCell(
  custom: CustomBusSeatLayout,
  targetRowIdx: number,
  targetCellIdx: number,
  value: number | null
): CustomBusSeatLayout {
  let next = value !== null ? value + 1 : null
  const nextRows = custom.rows.map((row, rIdx): CustomSeatRow => {
    if (rIdx < targetRowIdx) return row

    if (row.kind === 'standard') {
      const cells = [...row.cells] as [
        number | null,
        number | null,
        number | null,
        number | null,
      ]
      for (let cIdx = 0; cIdx < cells.length; cIdx++) {
        if (rIdx === targetRowIdx && cIdx < targetCellIdx) continue
        if (rIdx === targetRowIdx && cIdx === targetCellIdx) {
          cells[cIdx] = value
          continue
        }
        if (next !== null && cells[cIdx] !== null) {
          cells[cIdx] = next++
        }
      }
      return { kind: 'standard', cells }
    }

    const cells = [...row.cells]
    for (let cIdx = 0; cIdx < cells.length; cIdx++) {
      if (rIdx === targetRowIdx && cIdx < targetCellIdx) continue
      if (rIdx === targetRowIdx && cIdx === targetCellIdx) {
        cells[cIdx] = value
        continue
      }
      if (next !== null && cells[cIdx] !== null) {
        cells[cIdx] = next++
      }
    }
    return { kind: 'last_row', cells }
  })

  return {
    ...custom,
    door_position: 'front_left',
    driver_position: 'front_right',
    ...(custom.cabin
      ? {
          cabin: {
            ...custom.cabin,
            door_position_relative: 'door_below_cabin',
          },
        }
      : {}),
    rows: nextRows,
  }
}

/**
 * Updates the cabin config independently. Because cabin seats use separate
 * C1..C10 numbering, deck row numbers are never shifted.
 */
export function cascadeDeckFromCabin(
  custom: CustomBusSeatLayout,
  cabin: CabinConfig
): CustomBusSeatLayout {
  return {
    ...custom,
    door_position: 'front_left',
    driver_position: 'front_right',
    cabin: {
      ...cabin,
      door_position_relative: 'door_below_cabin',
    },
  }
}

/**
 * Extracts all seat IDs from a layout in visual order (cabin IDs 101..110 first, then deck 1..N).
 */
export function getAllSeatNumbersFromLayout(layout: BusSeatLayout): number[] {
  const result: number[] = []
  if (layout.cabin) {
    result.push(...layout.cabin.seats)
  }
  for (const row of layout.rows) {
    if (row.kind === 'last_row') {
      for (const s of row.seats) {
        if (s !== null) result.push(s)
      }
    } else {
      for (const s of row.left) {
        if (s !== null) result.push(s)
      }
      for (const s of row.right) {
        if (s !== null) result.push(s)
      }
    }
  }
  return result
}

/**
 * Validates and normalizes submitted seat IDs (deck 1..99 and cabin 101..110 for C1..C10).
 */
export function validateSelectedSeatNumbers(
  input: unknown,
  maxSeatNumber?: number,
  allowedSeats?: Set<number>
): { valid: boolean; seats: number[]; error?: string } {
  if (!Array.isArray(input) || input.length === 0) {
    return { valid: false, seats: [], error: 'Please select at least one seat.' }
  }

  if (input.length > 20) {
    return { valid: false, seats: [], error: 'Maximum 20 seats can be booked at once.' }
  }

  const seen = new Set<number>()
  const seats: number[] = []

  for (const raw of input) {
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1) {
      return { valid: false, seats: [], error: 'Seat numbers must be positive integers.' }
    }
    if (allowedSeats && !allowedSeats.has(raw)) {
      return {
        valid: false,
        seats: [],
        error: `Seat ${formatSeatLabel(raw)} does not exist on this bus layout.`,
      }
    }
    if (!allowedSeats && maxSeatNumber !== undefined && raw > maxSeatNumber) {
      return {
        valid: false,
        seats: [],
        error: `Seat ${formatSeatLabel(raw)} is invalid for a ${maxSeatNumber}-seat bus.`,
      }
    }
    if (seen.has(raw)) {
      return { valid: false, seats: [], error: `Duplicate seat ${formatSeatLabel(raw)} selected.` }
    }
    seen.add(raw)
    seats.push(raw)
  }

  seats.sort(compareSeatIds)
  return { valid: true, seats }
}

/**
 * Formats an integer array of seat IDs for UI display (e.g. [1, 102, 101] -> "C1, C2, 1").
 */
export function formatSeatNumbers(seats: number[] | null | undefined): string {
  if (!seats || seats.length === 0) return '—'
  return [...seats].sort(compareSeatIds).map(formatSeatLabel).join(', ')
}
