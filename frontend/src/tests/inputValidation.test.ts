import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  isValidUuid,
  isValidIsoDate,
  isValidEmail,
  isValidIntInRange,
  sanitizeFilterUuids,
  sanitizePlainText,
} from '../lib/inputValidation'

describe('inputValidation', () => {
  it('validates UUIDs and rejects SQL / PostgREST injection strings', () => {
    assert.equal(isValidUuid('745c32b1-ec53-4a23-aa3a-8ff14a1d2728'), true)
    assert.equal(isValidUuid("' OR 1=1 --"), false)
    assert.equal(isValidUuid('745c32b1-ec53-4a23-aa3a-8ff14a1d2728,id.neq.0'), false)
    assert.equal(isValidUuid(''), false)
    assert.equal(isValidUuid(null), false)
  })

  it('validates strict calendar ISO dates', () => {
    assert.equal(isValidIsoDate('2026-12-19'), true)
    assert.equal(isValidIsoDate('2026-02-30'), false)
    assert.equal(isValidIsoDate('2026-13-01'), false)
    assert.equal(isValidIsoDate("2026-12-19'; DROP TABLE bookings;--"), false)
  })

  it('validates email format and max length', () => {
    assert.equal(isValidEmail('user@example.com'), true)
    assert.equal(isValidEmail("admin'--@example.com"), true) // valid chars, parameterized safely
    assert.equal(isValidEmail('not-an-email'), false)
    assert.equal(isValidEmail(`${'a'.repeat(250)}@b.com`), false)
  })

  it('validates integer ranges', () => {
    assert.equal(isValidIntInRange(2, 1, 20), true)
    assert.equal(isValidIntInRange(0, 1, 20), false)
    assert.equal(isValidIntInRange(2.5, 1, 20), false)
    assert.equal(isValidIntInRange(21, 1, 20), false)
  })

  it('filters non-UUID entries out of PostgREST filter arrays', () => {
    const valid = '745c32b1-ec53-4a23-aa3a-8ff14a1d2728'
    assert.deepEqual(
      sanitizeFilterUuids([valid, 'evil),driver_id.neq.(null', "' OR '1'='1"]),
      [valid]
    )
  })

  it('strips control chars / null bytes and enforces max length', () => {
    assert.equal(sanitizePlainText('Hello\u0000World\u0007', 20), 'HelloWorld')
    assert.equal(sanitizePlainText('abcdef', 3), 'abc')
  })
})
