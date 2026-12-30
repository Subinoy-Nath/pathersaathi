import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  evaluateRouteBookingEligibility,
  groupStopsIntoTimedSegments,
  hasStopTime,
  isValidHHMM,
  resolveStationTime,
} from '../lib/routeStops'

describe('routeStops helpers', () => {
  it('detects empty and placeholder times accurately', () => {
    assert.equal(hasStopTime('08:30'), true)
    assert.equal(hasStopTime(' 9:05 AM '), true)
    assert.equal(hasStopTime(''), false)
    assert.equal(hasStopTime('   '), false)
    assert.equal(hasStopTime('--:--'), false)
    assert.equal(hasStopTime('--'), false)
    assert.equal(hasStopTime('—'), false)
    assert.equal(hasStopTime(null), false)
    assert.equal(hasStopTime(undefined), false)
  })

  it('validates HH:MM time format', () => {
    assert.equal(isValidHHMM('00:00'), true)
    assert.equal(isValidHHMM('8:05'), true)
    assert.equal(isValidHHMM('23:59'), true)
    assert.equal(isValidHHMM('24:00'), false)
    assert.equal(isValidHHMM('12:60'), false)
    assert.equal(isValidHHMM(''), false)
  })

  it('groups consecutive untimed stops between timed main stops', () => {
    const segments = groupStopsIntoTimedSegments([
      { name: 'Silchar', time: '08:00', isOrigin: true },
      { name: 'Stop A', time: '' },
      { name: 'Stop B', time: '--:--' },
      { name: 'Badarpur', time: '09:15' },
      { name: 'Stop C', time: null },
      { name: 'Sribhumi', time: '10:30', isDestination: true },
    ])

    assert.equal(segments.length, 5)
    assert.equal(segments[0].kind, 'stop')
    assert.equal(segments[0].stop.name, 'Silchar')

    assert.equal(segments[1].kind, 'hidden_group')
    assert.deepEqual(
      segments[1].stops.map((s) => s.name),
      ['Stop A', 'Stop B']
    )

    assert.equal(segments[2].kind, 'stop')
    assert.equal(segments[2].stop.name, 'Badarpur')

    assert.equal(segments[3].kind, 'hidden_group')
    assert.deepEqual(
      segments[3].stops.map((s) => s.name),
      ['Stop C']
    )

    assert.equal(segments[4].kind, 'stop')
    assert.equal(segments[4].stop.name, 'Sribhumi')
  })

  it('keeps origin and destination visible even when times are blank', () => {
    const segments = groupStopsIntoTimedSegments([
      { name: 'Silchar', time: '', isOrigin: true },
      { name: 'Stop A', time: '' },
      { name: 'Sribhumi', time: '', isDestination: true },
    ])

    assert.equal(segments.length, 3)
    assert.equal(segments[0].kind, 'stop')
    assert.equal(segments[1].kind, 'hidden_group')
    assert.equal(segments[2].kind, 'stop')
  })

  it('resolves station times cleanly and enforces timed-only booking', () => {
    const route = {
      origin_id: 'loc-origin',
      destination_id: 'loc-dest',
      origin: { name: 'Silchar' },
      destination: { name: 'Sribhumi' },
      route_stops: [
        { location_id: 'loc-timed', location: { name: 'Badarpur' } },
        { location_id: 'loc-untimed', location: { name: 'Kaliganj' } },
      ],
    }

    const stationTimes = [
      { name: 'Silchar', stop_order: 0, time: '08:00' },
      { name: 'Badarpur', stop_order: 1, time: '09:15' },
      { name: 'Kaliganj', stop_order: 2, time: '' },
      { name: 'Sribhumi', stop_order: 3, time: '10:30' },
    ]

    assert.equal(resolveStationTime(stationTimes, 'Badarpur'), '09:15')
    assert.equal(resolveStationTime(stationTimes, 'Kaliganj'), null)

    // Origin -> Destination -> bookable
    assert.equal(
      evaluateRouteBookingEligibility(route, stationTimes, 'loc-origin', 'loc-dest').bookable,
      true
    )

    // Origin -> Timed intermediate -> bookable
    assert.equal(
      evaluateRouteBookingEligibility(route, stationTimes, 'loc-origin', 'loc-timed').bookable,
      true
    )

    // Origin -> Untimed intermediate -> NOT bookable
    const blockedDest = evaluateRouteBookingEligibility(
      route,
      stationTimes,
      'loc-origin',
      'loc-untimed'
    )
    assert.equal(blockedDest.bookable, false)
    assert.deepEqual(blockedDest.untimedStops, ['Kaliganj'])
    assert.equal(
      blockedDest.message,
      'Booking is not available from this station. Please modify your search.'
    )

    // Untimed intermediate -> Destination -> NOT bookable
    const blockedPickup = evaluateRouteBookingEligibility(
      route,
      stationTimes,
      'loc-untimed',
      'loc-dest'
    )
    assert.equal(blockedPickup.bookable, false)
    assert.deepEqual(blockedPickup.untimedStops, ['Kaliganj'])
    assert.equal(
      blockedPickup.message,
      'Booking is not available from this station. Please modify your search.'
    )

    // Legacy schedule with null station_times: origin->dest bookable, intermediate NOT bookable
    assert.equal(
      evaluateRouteBookingEligibility(route, null, 'loc-origin', 'loc-dest').bookable,
      true
    )
    assert.equal(
      evaluateRouteBookingEligibility(route, null, 'loc-origin', 'loc-timed').bookable,
      false
    )
  })
})
