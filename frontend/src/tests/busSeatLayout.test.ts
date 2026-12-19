import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  generateBusSeatLayout,
  getAllSeatNumbersFromLayout,
  validateSelectedSeatNumbers,
  formatSeatNumbers,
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

  it('formats seat numbers cleanly', () => {
    assert.equal(formatSeatNumbers([12, 6, 13]), '6, 12, 13')
    assert.equal(formatSeatNumbers(null), '—')
  })
})
