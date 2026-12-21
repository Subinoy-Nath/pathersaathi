export type CabinSide = 'front_left' | 'front_right'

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

  const seen = new Set<number>()
  const duplicates = new Set<number>()
  let seatCount = 0
  let maxSeatNumber = 0
  const cleanRows: CustomSeatRow[] = []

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
    if (r.cells.length < 1 || r.cells.length > expectedLen || (r.kind === 'standard' && r.cells.length !== 4)) {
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
      if (seen.has(rawCell)) {
        duplicates.add(rawCell)
      } else {
        seen.add(rawCell)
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
      error: `Duplicate seat number${duplicateSeats.length === 1 ? '' : 's'}: ${duplicateSeats.join(', ')}. Every seat must have a unique integer.`,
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
      door_position: doorPos,
      driver_position: driverPos,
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
 * Converts a validated CustomBusSeatLayout into a renderable BusSeatLayout.
 */
export function customToBusSeatLayout(custom: CustomBusSeatLayout): BusSeatLayout {
  let totalSeats = 0
  let standardRowCount = 0
  let lastRowCount = 0

  const rows: BusSeatRow[] = custom.rows.map((row, idx) => {
    if (row.kind === 'last_row') {
      lastRowCount += row.cells.filter((c) => c !== null).length
      totalSeats += row.cells.filter((c) => c !== null).length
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
    doorPosition: custom.door_position,
    driverPosition: custom.driver_position,
    rows,
    remainderCount: 0,
    standardRowCount,
    lastRowCount,
  }
}

/**
 * Re-numbers all occupied (non-null) seats sequentially 1..N from top-left to bottom-right.
 */
export function autoNumberCustomLayout(custom: CustomBusSeatLayout): CustomBusSeatLayout {
  let next = 1
  return {
    ...custom,
    rows: custom.rows.map((row) => {
      if (row.kind === 'standard') {
        const mapped = row.cells.map((c) => (c !== null ? next++ : null)) as [
          number | null,
          number | null,
          number | null,
          number | null,
        ]
        return { kind: 'standard', cells: mapped }
      }
      return {
        kind: 'last_row',
        cells: row.cells.map((c) => (c !== null ? next++ : null)),
      }
    }),
  }
}

/**
 * Extracts all seat numbers from a layout in visual order.
 */
export function getAllSeatNumbersFromLayout(layout: BusSeatLayout): number[] {
  const result: number[] = []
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
 * Validates and normalizes submitted integer seat numbers.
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
        error: `Seat ${raw} does not exist on this bus layout.`,
      }
    }
    if (!allowedSeats && maxSeatNumber !== undefined && raw > maxSeatNumber) {
      return {
        valid: false,
        seats: [],
        error: `Seat ${raw} is invalid for a ${maxSeatNumber}-seat bus.`,
      }
    }
    if (seen.has(raw)) {
      return { valid: false, seats: [], error: `Duplicate seat number ${raw} selected.` }
    }
    seen.add(raw)
    seats.push(raw)
  }

  seats.sort((a, b) => a - b)
  return { valid: true, seats }
}

/**
 * Formats an integer array of seat numbers for compact UI display.
 */
export function formatSeatNumbers(seats: number[] | null | undefined): string {
  if (!seats || seats.length === 0) return '—'
  return [...seats].sort((a, b) => a - b).join(', ')
}
