const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const {
  ARRIVAL_RADIUS_METERS,
  MAX_ACCURACY_METERS,
  MAX_OBSERVATION_AGE_MS,
  MAX_SAMPLE_SEQUENCE_GAP_MS,
  MIN_EFFECTIVE_ARRIVAL_RADIUS_METERS,
  REQUIRED_CONSECUTIVE_FIXES,
  RESIDENT_ACCURACY_PENALTY_CAP_METERS,
  UNCERTAINTY_RADIUS_WEIGHT,
  evaluateRouteArrival,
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

test('bounded confidence heuristic calculates and enforces exact adaptive-radius boundaries', () => {
  assert.equal(ARRIVAL_RADIUS_METERS, 20);
  assert.equal(MAX_ACCURACY_METERS, 30);
  assert.equal(MAX_OBSERVATION_AGE_MS, 20_000);
  assert.equal(MAX_SAMPLE_SEQUENCE_GAP_MS, 30_000);
  assert.equal(MIN_EFFECTIVE_ARRIVAL_RADIUS_METERS, 8);
  assert.equal(RESIDENT_ACCURACY_PENALTY_CAP_METERS, 30);
  assert.equal(UNCERTAINTY_RADIUS_WEIGHT, 0.35);
  assert.equal(REQUIRED_CONSECUTIVE_FIXES, 3);

  const lowUncertaintyRadius = 20 - Math.hypot(2, 2) * UNCERTAINTY_RADIUS_WEIGHT;
  const boundary = evaluateRouteArrival({
    ...trusted,
    accuracyMeters: 2,
    residentAccuracyMeters: 2,
    distanceMeters: lowUncertaintyRadius,
  });
  assert.ok(Math.abs(boundary.effectiveArrivalRadiusMeters - lowUncertaintyRadius) < 1e-9);
  assert.equal(boundary.consecutiveFixCount, 1);
  assert.equal(evaluateRouteArrival({
    ...trusted,
    accuracyMeters: 2,
    residentAccuracyMeters: 2,
    distanceMeters: lowUncertaintyRadius + 0.001,
  }).consecutiveFixCount, 0);

  assert.equal(evaluateRouteArrival({
    ...trusted,
    accuracyMeters: 0,
    residentAccuracyMeters: 0,
    distanceMeters: 20,
  }).effectiveArrivalRadiusMeters, 20);
});

test('high or unavailable resident uncertainty is capped and cannot permanently block coincident fixes', () => {
  const highUncertainty = evaluateRouteArrival({ ...trusted, accuracyMeters: 30, residentAccuracyMeters: 100, distanceMeters: 7.9 });
  assert.equal(highUncertainty.residentPenaltyMeters, 30);
  assert.equal(highUncertainty.effectiveArrivalRadiusMeters, 8);
  assert.equal(highUncertainty.consecutiveFixCount, 1);

  const unavailable = evaluateRouteArrival({ ...trusted, accuracyMeters: 30, residentAccuracyMeters: null, distanceMeters: 7.9 });
  assert.equal(unavailable.residentPenaltyMeters, 30);
  assert.equal(unavailable.effectiveArrivalRadiusMeters, 8);
  assert.equal(unavailable.consecutiveFixCount, 1);
  assert.equal(evaluateRouteArrival({ ...trusted, accuracyMeters: 30, residentAccuracyMeters: null, distanceMeters: 8.001 }).consecutiveFixCount, 0);
});

test('reported production uncertainty and normal stationary fluctuations validate in three bounded fixes', () => {
  const production = {
    ...trusted,
    latitude: 14.2054755,
    longitude: 121.0959708,
    residentAccuracyMeters: 13.404000282287598,
  };
  const first = evaluateRouteArrival({ ...production, accuracyMeters: 13.404000282287598, distanceMeters: 0.5502030953065881 });
  assert.equal(first.consecutiveFixCount, 1);
  const second = evaluateRouteArrival({
    ...production,
    capturedAt: now + 4_000,
    nowMs: now + 5_000,
    accuracyMeters: 17.2,
    distanceMeters: 2.4,
    previousObservedAt: first.observedAt,
    previousLatitude: first.latitude,
    previousLongitude: first.longitude,
    previousAccuracyMeters: first.accuracyMeters,
    consecutiveFixCount: first.consecutiveFixCount,
  });
  assert.equal(second.arrived, false);
  assert.equal(second.consecutiveFixCount, 2);
  const third = evaluateRouteArrival({
    ...production,
    capturedAt: now + 9_000,
    nowMs: now + 10_000,
    accuracyMeters: 21.5,
    distanceMeters: 3.8,
    previousObservedAt: second.observedAt,
    previousLatitude: second.latitude,
    previousLongitude: second.longitude,
    previousAccuracyMeters: second.accuracyMeters,
    consecutiveFixCount: second.consecutiveFixCount,
  });
  assert.equal(third.arrived, true);
  assert.equal(third.consecutiveFixCount, 3);
});

test('an interleaved weak Web fix cannot erase valid Android evidence', () => {
  const first = evaluateRouteArrival({ ...trusted, accuracyMeters: 14, residentAccuracyMeters: 13.404, distanceMeters: 1 });
  const weakWebFix = evaluateRouteArrival({
    ...trusted,
    capturedAt: now + 4_000,
    nowMs: now + 5_000,
    accuracyMeters: 80,
    residentAccuracyMeters: 13.404,
    distanceMeters: 1,
    previousObservedAt: first.observedAt,
    consecutiveFixCount: first.consecutiveFixCount,
  });
  assert.equal(weakWebFix.accepted, false);
  assert.equal(weakWebFix.reason, 'inaccurate-fix');
  assert.equal(weakWebFix.resetConsecutive, false);
});

test('stale, inaccurate, duplicate, inconsistent, and pre-dispatch fixes are rejected', () => {
  assert.equal(evaluateRouteArrival({ ...trusted, capturedAt: now - 20_001, distanceMeters: 0 }).accepted, false);
  assert.equal(evaluateRouteArrival({ ...trusted, accuracyMeters: 30.1, distanceMeters: 0 }).accepted, false);
  assert.equal(evaluateRouteArrival({ ...trusted, capturedAt: now + 2_001, distanceMeters: 0 }).accepted, false);
  assert.equal(evaluateRouteArrival({ ...trusted, capturedAt: Date.parse(acknowledgedAt) - 1, distanceMeters: 0 }).accepted, false);
  assert.equal(evaluateRouteArrival({ ...trusted, distanceMeters: 0, previousObservedAt: new Date(trusted.capturedAt) }).reason, 'duplicate-fix');
  assert.equal(evaluateRouteArrival({
    ...trusted,
    distanceMeters: 0,
    previousObservedAt: new Date(trusted.capturedAt - 5_000),
    previousLatitude: 13,
    previousLongitude: 120,
    previousAccuracyMeters: 5,
    consecutiveFixCount: 2,
  }).reason, 'inconsistent-fix');
});

test('adaptive boundary prevents premature rerouting and resets consecutive validation', () => {
  const result = evaluateRouteArrival({
    ...trusted,
    accuracyMeters: 30,
    residentAccuracyMeters: 100,
    distanceMeters: 8.001,
    consecutiveFixCount: 2,
  });
  assert.equal(result.accepted, true);
  assert.equal(result.resetConsecutive, true);
  assert.equal(result.consecutiveFixCount, 0);
});

test('arrival evidence expires instead of surviving a long sampling gap', () => {
  const result = evaluateRouteArrival({
    ...trusted,
    capturedAt: now,
    accuracyMeters: 14,
    residentAccuracyMeters: 13.404,
    distanceMeters: 1,
    previousObservedAt: new Date(now - MAX_SAMPLE_SEQUENCE_GAP_MS - 1),
    previousLatitude: trusted.latitude,
    previousLongitude: trusted.longitude,
    previousAccuracyMeters: 14,
    consecutiveFixCount: 2,
  });
  assert.equal(result.sequenceExpired, true);
  assert.equal(result.consecutiveFixCount, 1);
  assert.equal(result.arrived, false);
});

test('route phase is persisted independently and does not confirm pickup or rescue status', () => {
  const controller = fs.readFileSync(path.join(__dirname, '../src/controllers/rescuerController.js'), 'utf8');
  const evacuationController = fs.readFileSync(path.join(__dirname, '../src/controllers/evacuationCenterController.js'), 'utf8');
  const reportController = fs.readFileSync(path.join(__dirname, '../src/controllers/reportController.js'), 'utf8');
  const migrations = fs.readFileSync(path.join(__dirname, '../src/config/schemaMigrations.js'), 'utf8');
  assert.match(controller, /route_to_evacuation_at = COALESCE\(route_to_evacuation_at, NOW\(\)\)/);
  assert.match(controller, /assignment\.route_to_evacuation_at \|\| assignment\.picked_up_at/);
  assert.match(controller, /route_arrival_sample_count = \$1/);
  assert.match(controller, /UPDATE backup_requests SET route_arrival_sample_count = 0/);
  assert.doesNotMatch(controller, /SET picked_up_at = COALESCE/);
  assert.doesNotMatch(controller, /status = 'in_progress'[\s\S]*route_to_evacuation_at/);
  assert.match(migrations, /version: 15[\s\S]*route_arrival_sample_count[\s\S]*location_accuracy_m/);
  assert.match(reportController, /location_captured_at,[\s\S]*location_accuracy_m/);
  assert.match(reportController, /rescueLocationObservation\?\.accuracyMeters \?\? null/);
  assert.match(evacuationController, /route_to_evacuation_at IS NOT NULL OR picked_up_at IS NOT NULL/);
  assert.match(evacuationController, /SET picked_up_at = COALESCE\(picked_up_at, NOW\(\)\)/);
});
