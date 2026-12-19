import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  isSensitiveErrorText,
  getSafeErrorMessage,
  getSafeAuthErrorMessage,
  sanitizeUserFacingMessage,
} from '../lib/errorMessages'

describe('errorMessages sanitizer', () => {
  it('detects SQL, PostgREST, migration, and schema leaks', () => {
    assert.equal(isSensitiveErrorText('relation "public.booking_seats" does not exist'), true)
    assert.equal(isSensitiveErrorText('duplicate key value violates unique constraint "idx_booking_seats_unique_active"'), true)
    assert.equal(isSensitiveErrorText('Could not find the function public.book_specific_seats in the schema cache'), true)
    assert.equal(isSensitiveErrorText('Apply migration 20261219000001_schedule_seat_bookings.sql'), true)
    assert.equal(isSensitiveErrorText('new row violates row-level security policy for table "bookings"'), true)
    assert.equal(isSensitiveErrorText('SERVER ERROR: ECONNREFUSED 127.0.0.1:5432'), true)
    assert.equal(isSensitiveErrorText('Configure SUPABASE_SERVICE_ROLE_KEY for direct admin creation.'), true)
    assert.equal(isSensitiveErrorText('Please select at least one seat.'), false)
    assert.equal(isSensitiveErrorText('Invalid phone number.'), false)
  })

  it('maps Postgres error codes to safe friendly messages', () => {
    assert.equal(
      getSafeErrorMessage({ code: '23505', message: 'duplicate key value violates unique constraint "users_pkey"' }, 'Fallback'),
      'This record already exists. Please use a different value.'
    )
    assert.equal(
      getSafeErrorMessage({ code: '42501', message: 'permission denied for table bookings' }, 'Fallback'),
      'You do not have permission to perform this action.'
    )
    assert.equal(
      getSafeErrorMessage({ code: '42P01', message: 'relation "public.foo" does not exist' }, 'Service unavailable.'),
      'Service unavailable.'
    )
    assert.equal(
      getSafeErrorMessage({ message: 'Some random internal crash with column "secret"' }, 'Something went wrong.'),
      'Something went wrong.'
    )
  })

  it('maps auth errors safely without exposing internals', () => {
    assert.equal(
      getSafeAuthErrorMessage({ message: 'Invalid login credentials' }, 'Auth failed.'),
      'Invalid email/phone or password. Please try again.'
    )
    assert.equal(
      getSafeAuthErrorMessage({ message: 'Database error saving new user: relation "public.users"' }, 'Could not create account.'),
      'Could not create account.'
    )
    assert.equal(
      getSafeAuthErrorMessage({ message: 'Email rate limit exceeded' }, 'Auth failed.'),
      'Too many attempts. Please wait a minute and try again.'
    )
  })

  it('sanitizes query/RPC user-facing messages', () => {
    assert.equal(
      sanitizeUserFacingMessage('Could not find table public.bookings', 'Something went wrong.'),
      'Something went wrong.'
    )
    assert.equal(
      sanitizeUserFacingMessage('You are not authorized for this trip.', 'Fallback'),
      'You are not authorized for this trip.'
    )
  })
})
