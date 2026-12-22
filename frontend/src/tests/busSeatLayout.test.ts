import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  generateBusSeatLayout,
  getAllSeatNumbersFromLayout,
  validateSelectedSeatNumbers,
  formatSeatNumbers,
  defaultToCustomLayout,
  validateCustomSeatLayout,
  customToBusSeatLayout,
  autoNumberCustomLayout,
  cascadeCustomLayoutFromCell,
  cascadeDeckFromCabin,
} from '../lib/busSeatLayout'

describe('generateBusSeatLayout', () => {
  const fleetCapacities = [30, 32, 38, 40, 41, 45, 29]

  for (const capacity of fleetCapacities) {
    it(`generates valid integer-only layout for ${capacity}-seat bus`, () => {
      const layout = generateBusSeatLayout(capacity)
      const seats = getAllSeatNumbersFromLayout(layout)

      assert.equal(layout.totalSeats, capacity)
      assert.equal(seats.length, capacity)
      assert.deepEqual(
        seats,
        Array.from({ length: capacity }, (_, i) => i + 1)
      )

      const lastRow = layout.rows[layout.rows.length - 1]
      assert.equal(lastRow.kind, 'last_row')
      if (lastRow.kind === 'last_row') {
        assert.equal(lastRow.seats.length, 5)
        assert.deepEqual(lastRow.seats, [
          capacity - 4,
          capacity - 3,
          capacity - 2,
          capacity - 1,
          capacity,
        ])
      }

      const standardRows = layout.rows.filter((r) => r.kind === 'standard')
      for (const row of standardRows) {
        assert.equal(row.kind, 'standard')
        if (row.kind === 'standard') {
          assert.equal(row.left.filter((s) => s !== null).length, 2)
          assert.equal(row.right.filter((s) => s !== null).length, 2)
        }
      }
    })
  }

  it('places 3 remainder seats in Row 1 for 40-seat bus', () => {
    const layout = generateBusSeatLayout(40)
    assert.equal(layout.remainderCount, 3)
    assert.equal(layout.standardRowCount, 8)
    assert.equal(layout.rows[0].kind, 'remainder')
    if (layout.rows[0].kind === 'remainder') {
      assert.deepEqual(layout.rows[0].left, [null, 1])
      assert.deepEqual(layout.rows[0].right, [2, 3])
    }
  })

  it('places 1 remainder seat in Row 1 for 30-seat bus', () => {
    const layout = generateBusSeatLayout(30)
    assert.equal(layout.remainderCount, 1)
    assert.equal(layout.standardRowCount, 6)
    assert.equal(layout.rows[0].kind, 'remainder')
    if (layout.rows[0].kind === 'remainder') {
      assert.deepEqual(layout.rows[0].left, [null, null])
      assert.deepEqual(layout.rows[0].right, [null, 1])
    }
  })

  it('has no remainder row for 41-seat bus (exact 4k+5)', () => {
    const layout = generateBusSeatLayout(41)
    assert.equal(layout.remainderCount, 0)
    assert.equal(layout.standardRowCount, 9)
    assert.equal(layout.rows[0].kind, 'standard')
  })

  it('rejects non-positive or non-integer capacities', () => {
    assert.throws(() => generateBusSeatLayout(0))
    assert.throws(() => generateBusSeatLayout(-5))
    assert.throws(() => generateBusSeatLayout(30.5))
  })
})

describe('validateSelectedSeatNumbers', () => {
  it('accepts valid sorted unique integer seats within bounds', () => {
    const res = validateSelectedSeatNumbers([13, 6, 12], 40)
    assert.equal(res.valid, true)
    assert.deepEqual(res.seats, [6, 12, 13])
  })

  it('rejects duplicates, floats, out-of-range, and empty arrays', () => {
    assert.equal(validateSelectedSeatNumbers([], 40).valid, false)
    assert.equal(validateSelectedSeatNumbers([5, 5], 40).valid, false)
    assert.equal(validateSelectedSeatNumbers([1.5], 40).valid, false)
    assert.equal(validateSelectedSeatNumbers([41], 40).valid, false)
    assert.equal(validateSelectedSeatNumbers([0], 40).valid, false)
  })

  it('formats seat numbers cleanly including separate cabin C-series seats', () => {
    assert.equal(formatSeatNumbers([12, 6, 13]), '6, 12, 13')
    assert.equal(formatSeatNumbers([1, 102, 5, 101]), 'C1, C2, 1, 5')
    assert.equal(formatSeatNumbers(null), '—')
  })
})

describe('customBusSeatLayout', () => {
  it('converts default layout to editable table and validates cleanly', () => {
    const custom = defaultToCustomLayout(30)
    const validated = validateCustomSeatLayout(custom)
    assert.equal(validated.valid, true)
    assert.equal(validated.seatCount, 30)
    assert.equal(validated.maxSeatNumber, 30)
    assert.equal(custom.door_position, 'front_left')
    assert.equal(custom.driver_position, 'front_right')
  })

  it('rejects duplicate seat numbers and same-side door/driver', () => {
    const dup = {
      version: 1,
      door_position: 'front_left',
      driver_position: 'front_right',
      rows: [{ kind: 'standard', cells: [1, 2, 2, 4] }],
    }
    const dupRes = validateCustomSeatLayout(dup)
    assert.equal(dupRes.valid, false)
    assert.deepEqual(dupRes.duplicateSeats, [2])

    const sameSide = {
      version: 1,
      door_position: 'front_left',
      driver_position: 'front_left',
      rows: [{ kind: 'standard', cells: [1, 2, 3, 4] }],
    }
    assert.equal(validateCustomSeatLayout(sameSide).valid, false)
  })

  it('auto-numbers occupied cells and keeps driver fixed at front_right', () => {
    const custom = autoNumberCustomLayout({
      version: 1,
      door_position: 'front_right',
      driver_position: 'front_left',
      rows: [
        { kind: 'standard', cells: [null, 9, 12, 15] },
        { kind: 'last_row', cells: [20, 21, 22, 23, 24] },
      ],
    })
    const renderable = customToBusSeatLayout(custom)
    assert.equal(renderable.doorPosition, 'front_left')
    assert.equal(renderable.driverPosition, 'front_right')
    assert.deepEqual(getAllSeatNumbersFromLayout(renderable), [1, 2, 3, 4, 5, 6, 7, 8])
  })

  it('supports separate cabin seat numbering (C1, C2, ...) independent of deck seats', () => {
    const withCabin = {
      version: 1 as const,
      door_position: 'front_left' as const,
      driver_position: 'front_right' as const,
      cabin: {
        enabled: true,
        start_seat: 1,
        end_seat: 3,
        door_position_relative: 'door_below_cabin' as const,
      },
      rows: [
        { kind: 'standard' as const, cells: [1, 2, 3, 4] as [number, number, number, number] },
        { kind: 'last_row' as const, cells: [5, 6, 7, 8, 9] },
      ],
    }

    const res = validateCustomSeatLayout(withCabin)
    assert.equal(res.valid, true)
    assert.equal(res.seatCount, 12)
    assert.equal(res.maxSeatNumber, 9)

    const renderable = customToBusSeatLayout(res.layout!)
    assert.equal(renderable.driverPosition, 'front_right')
    assert.equal(renderable.cabin?.doorOrder, 'door_below_cabin')
    assert.deepEqual(renderable.cabin?.seats, [101, 102, 103])
    assert.deepEqual(getAllSeatNumbersFromLayout(renderable), [
      101, 102, 103, 1, 2, 3, 4, 5, 6, 7, 8, 9,
    ])

    // Duplicate within deck rows is still rejected
    const dupDeck = {
      ...withCabin,
      rows: [
        { kind: 'standard' as const, cells: [3, 3, 6, 7] as [number, number, number, number] },
      ],
    }
    const dupRes = validateCustomSeatLayout(dupDeck)
    assert.equal(dupRes.valid, false)
    assert.deepEqual(dupRes.duplicateSeats, [3])

    // Auto-number renumbers cabin separately to C1..C3 and deck separately to 1..4
    const renumbered = autoNumberCustomLayout({
      ...withCabin,
      cabin: { ...withCabin.cabin, start_seat: 4, end_seat: 6 },
      rows: [{ kind: 'standard', cells: [null, 20, 21, 22] }],
    })
    assert.equal(renumbered.cabin?.start_seat, 1)
    assert.equal(renumbered.cabin?.end_seat, 3)
    assert.deepEqual(renumbered.rows[0].cells, [null, 1, 2, 3])

    // Invalid ranges rejected (end < start or > C10)
    assert.equal(
      validateCustomSeatLayout({
        ...withCabin,
        cabin: { ...withCabin.cabin, start_seat: 5, end_seat: 2 },
      }).valid,
      false
    )
    assert.equal(
      validateCustomSeatLayout({
        ...withCabin,
        cabin: { ...withCabin.cabin, start_seat: 1, end_seat: 15 },
      }).valid,
      false
    )
  })

  it('fixes door below cabin and keeps deck numbers independent of cabin range', () => {
    const base = {
      version: 1 as const,
      door_position: 'front_left' as const,
      driver_position: 'front_right' as const,
      cabin: {
        enabled: true,
        start_seat: 1,
        end_seat: 2,
        door_position_relative: 'door_above_cabin' as const,
      },
      rows: [
        { kind: 'standard' as const, cells: [1, null, 2, 3] as [number, number | null, number, number] },
        { kind: 'last_row' as const, cells: [4, 5, 6, 7, 8] },
      ],
    }

    // Even if input says door_above_cabin, rendered layout fixes it below cabin
    const rendered = customToBusSeatLayout(base)
    assert.equal(rendered.driverPosition, 'front_right')
    assert.equal(rendered.doorPosition, 'front_left')
    assert.equal(rendered.cabin?.doorOrder, 'door_below_cabin')

    // Updating cabin range C1..C2 -> C1..C4 does NOT shift deck seat numbers
    const afterCabin = cascadeDeckFromCabin(base, { ...base.cabin, end_seat: 4 })
    assert.equal(afterCabin.cabin?.door_position_relative, 'door_below_cabin')
    assert.deepEqual(afterCabin.rows[0].cells, [1, null, 2, 3])
    assert.deepEqual(afterCabin.rows[1].cells, [4, 5, 6, 7, 8])

    // Updating Row 1 Col 3 (2) -> 10 cascades only subsequent occupied deck cells
    const afterCell = cascadeCustomLayoutFromCell(afterCabin, 0, 2, 10)
    assert.deepEqual(afterCell.rows[0].cells, [1, null, 10, 11])
    assert.deepEqual(afterCell.rows[1].cells, [12, 13, 14, 15, 16])

    // Clearing a cell to null preserves subsequent numbers
    const afterClear = cascadeCustomLayoutFromCell(afterCell, 0, 2, null)
    assert.deepEqual(afterClear.rows[0].cells, [1, null, null, 11])
    assert.deepEqual(afterClear.rows[1].cells, [12, 13, 14, 15, 16])
  })
})
