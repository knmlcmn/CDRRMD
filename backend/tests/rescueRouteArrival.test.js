const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const {
  ARRIVAL_RADIUS_METERS,
  CROSS_DEVICE_MAX_ARRIVAL_RADIUS_METERS,
  CROSS_DEVICE_MAX_RESPONDER_ACCURACY_METERS,
  MAX_ACCURACY_METERS,
  MAX_OBSERVATION_AGE_MS,
  MIN_EFFECTIVE_ARRIVAL_RADIUS_METERS,
  REQUIRED_CONSECUTIVE_FIXES,
  RESIDENT_ACCURACY_PENALTY_CAP_METERS,
  UNCERTAINTY_RADIUS_WEIGHT,
  evaluateRouteArrival,
  resolveObservedAtMs,
} = require('../src/services/rescueRouteArrivalService');

const now = Date.parse('2026-12-16T04:00:30.000Z');
const acknowledgedAt = '2026-12-16T04:00:00.000Z';
const trusted = {
  nowMs: now,
  capturedAt: now - 1_000,
  accuracyMeters: 5,
  residentAccuracyMeters: 5,
  acknowledgedAt,
  latitude: 14.2,
  longitude: 121.1,
};

test('arrival uses one reasonably reliable fix inside a bounded confidence-adjusted zone', () => {
  assert.equal(ARRIVAL_RADIUS_METERS, 25);
  assert.equal(MAX_ACCURACY_METERS, 50);
  assert.equal(MAX_OBSERVATION_AGE_MS, 20_000);
  assert.equal(MIN_EFFECTIVE_ARRIVAL_RADIUS_METERS, 12);
  assert.equal(RESIDENT_ACCURACY_PENALTY_CAP_METERS, 50);
  assert.equal(UNCERTAINTY_RADIUS_WEIGHT, 0.2);
  assert.equal(REQUIRED_CONSECUTIVE_FIXES, 1);

  const effectiveRadius = 25 - Math.hypot(10, 10) * UNCERTAINTY_RADIUS_WEIGHT;
  const boundary = evaluateRouteArrival({
    ...trusted,
    accuracyMeters: 10,
    residentAccuracyMeters: 10,
    distanceMeters: effectiveRadius,
  });
  assert.ok(Math.abs(boundary.effectiveArrivalRadiusMeters - effectiveRadius) < 1e-9);
  assert.equal(boundary.arrived, true);
  assert.equal(evaluateRouteArrival({
    ...trusted,
    accuracyMeters: 10,
    residentAccuracyMeters: 10,
    distanceMeters: effectiveRadius + 0.001,
  }).arrived, false);
});

test('affected production overlap transitions immediately with its observed uncertainty', () => {
  const result = evaluateRouteArrival({
    ...trusted,
    latitude: 14.2054755,
    longitude: 121.0959708,
    residentAccuracyMeters: 13.404000282287598,
    accuracyMeters: 12.123000144958496,
    distanceMeters: 0.5502030953065881,
  });
  assert.equal(result.arrived, true);
  assert.equal(result.consecutiveFixCount, 1);
  assert.ok(Math.abs(result.effectiveArrivalRadiusMeters - 21.38539431703966) < 1e-9);
});

test('RPT-2026-000003 uses a bounded raw-coordinate fallback for coarse Web GPS', () => {
  assert.equal(CROSS_DEVICE_MAX_RESPONDER_ACCURACY_METERS, 20);
  assert.equal(CROSS_DEVICE_MAX_ARRIVAL_RADIUS_METERS, 30);

  const productionCase = evaluateRouteArrival({
    ...trusted,
    latitude: 14.2054755,
    longitude: 121.0959775,
    residentAccuracyMeters: 149,
    accuracyMeters: 15.36400032043457,
    distanceMeters: 25.345390397501543,
  });
  assert.equal(productionCase.arrived, true);
  assert.equal(productionCase.boundedCrossDeviceTolerance, true);
  assert.equal(productionCase.effectiveArrivalRadiusMeters, 30);
  assert.equal(productionCase.reason, 'inside-bounded-cross-device-zone');

  assert.equal(evaluateRouteArrival({
    ...trusted,
    residentAccuracyMeters: 149,
    accuracyMeters: 15.36400032043457,
    distanceMeters: 30.001,
  }).arrived, false);
  assert.equal(evaluateRouteArrival({
    ...trusted,
    residentAccuracyMeters: 149,
    accuracyMeters: 20.001,
    distanceMeters: 25.345390397501543,
  }).arrived, false);
  assert.equal(evaluateRouteArrival({
    ...trusted,
    residentAccuracyMeters: 49,
    accuracyMeters: 15,
    distanceMeters: 25.345390397501543,
  }).arrived, false);
});

test('stationary overlap remains valid at the gross-accuracy boundary without widening the zone', () => {
  const result = evaluateRouteArrival({
    ...trusted,
    accuracyMeters: 50,
    residentAccuracyMeters: null,
    distanceMeters: 0,
  });
  assert.equal(result.arrived, true);
  assert.equal(result.effectiveArrivalRadiusMeters, 12);
  assert.equal(evaluateRouteArrival({
    ...trusted,
    accuracyMeters: 50,
    residentAccuracyMeters: null,
    distanceMeters: 12.001,
  }).arrived, false);
});

test('stale, grossly inaccurate, future, pre-dispatch, and invalid fixes are rejected', () => {
  assert.equal(evaluateRouteArrival({ ...trusted, capturedAt: now - 20_001, distanceMeters: 0 }).reason, 'stale-or-future-fix');
  assert.equal(evaluateRouteArrival({ ...trusted, accuracyMeters: 50.1, distanceMeters: 0 }).reason, 'grossly-inaccurate-fix');
  assert.equal(evaluateRouteArrival({ ...trusted, capturedAt: now + 2_001, distanceMeters: 0 }).accepted, false);
  assert.equal(evaluateRouteArrival({
    ...trusted,
    nowMs: Date.parse(acknowledgedAt) + 10_000,
    capturedAt: Date.parse(acknowledgedAt) - 1,
    distanceMeters: 0,
  }).reason, 'pre-dispatch-fix');
  assert.equal(evaluateRouteArrival({ ...trusted, latitude: 91, distanceMeters: 0 }).reason, 'invalid-fix');
  assert.equal(evaluateRouteArrival({ ...trusted, distanceMeters: -1 }).reason, 'invalid-fix');
});

test('same-device observation age avoids cross-device wall-clock rejection without relaxing safety bounds', () => {
  const laptopClockAheadMs = 90_000;
  const result = evaluateRouteArrival({
    ...trusted,
    capturedAt: now + laptopClockAheadMs,
    observationAgeMs: 1_000,
    distanceMeters: 0.5502030953065881,
    accuracyMeters: 12.123000144958496,
    residentAccuracyMeters: 13.404000282287598,
  });
  assert.equal(result.accepted, true);
  assert.equal(result.arrived, true);
  assert.equal(result.observedAt.getTime(), now - 1_000);
  assert.equal(result.effectiveArrivalRadiusMeters, 25 - Math.hypot(
    12.123000144958496,
    13.404000282287598,
  ) * UNCERTAINTY_RADIUS_WEIGHT);

  assert.equal(evaluateRouteArrival({
    ...trusted,
    capturedAt: now + laptopClockAheadMs,
    observationAgeMs: MAX_OBSERVATION_AGE_MS + 1,
    distanceMeters: 0,
  }).reason, 'stale-or-future-fix');
  assert.equal(resolveObservedAtMs({
    nowMs: now,
    capturedAt: now + laptopClockAheadMs,
    observationAgeMs: -1,
  }), Number.NaN);
});

test('route phase is persisted independently and does not confirm pickup or rescue status', () => {
  const controller = fs.readFileSync(path.join(__dirname, '../src/controllers/rescuerController.js'), 'utf8');
  const evacuationController = fs.readFileSync(path.join(__dirname, '../src/controllers/evacuationCenterController.js'), 'utf8');
  const reportController = fs.readFileSync(path.join(__dirname, '../src/controllers/reportController.js'), 'utf8');
  assert.match(controller, /route_to_evacuation_at = COALESCE\(route_to_evacuation_at, NOW\(\)\)/);
  assert.match(controller, /assignment\.route_to_evacuation_at \|\| assignment\.picked_up_at/);
  assert.doesNotMatch(controller, /SET picked_up_at = COALESCE/);
  assert.doesNotMatch(controller, /status = 'in_progress'[\s\S]*route_to_evacuation_at/);
  assert.match(reportController, /location_captured_at,[\s\S]*location_accuracy_m/);
  assert.match(evacuationController, /route_to_evacuation_at IS NOT NULL OR picked_up_at IS NOT NULL/);
  assert.match(evacuationController, /SET picked_up_at = COALESCE\(picked_up_at, NOW\(\)\)/);
});
