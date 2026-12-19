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
      seats: number[]
    }

export interface BusSeatLayout {
  totalSeats: number
  rows: BusSeatRow[]
  remainderCount: number
  standardRowCount: number
  lastRowCount: number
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
    rows,
    remainderCount,
    standardRowCount,
    lastRowCount,
  }
}

/**
 * Extracts all seat numbers from a layout in visual order.
 */
export function getAllSeatNumbersFromLayout(layout: BusSeatLayout): number[] {
  const result: number[] = []
  for (const row of layout.rows) {
    if (row.kind === 'last_row') {
      result.push(...row.seats)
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
  maxSeatNumber?: number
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
    if (maxSeatNumber !== undefined && raw > maxSeatNumber) {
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
