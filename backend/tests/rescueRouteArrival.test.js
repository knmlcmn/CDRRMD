const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const {
  ARRIVAL_RADIUS_METERS,
  MAX_ACCURACY_METERS,
  MAX_OBSERVATION_AGE_MS,
  MIN_EFFECTIVE_ARRIVAL_RADIUS_METERS,
  REQUIRED_CONSECUTIVE_FIXES,
  RESIDENT_ACCURACY_PENALTY_CAP_METERS,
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

test('bounded RSS heuristic calculates and enforces exact adaptive-radius boundaries', () => {
  assert.equal(ARRIVAL_RADIUS_METERS, 20);
  assert.equal(MAX_ACCURACY_METERS, 10);
  assert.equal(MAX_OBSERVATION_AGE_MS, 10_000);
  assert.equal(MIN_EFFECTIVE_ARRIVAL_RADIUS_METERS, 10);
  assert.equal(RESIDENT_ACCURACY_PENALTY_CAP_METERS, 10);
  assert.equal(REQUIRED_CONSECUTIVE_FIXES, 3);

  const lowUncertaintyRadius = 20 - Math.hypot(2, 2);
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
  const highUncertainty = evaluateRouteArrival({ ...trusted, accuracyMeters: 10, residentAccuracyMeters: 100, distanceMeters: 10 });
  assert.equal(highUncertainty.residentPenaltyMeters, 10);
  assert.equal(highUncertainty.effectiveArrivalRadiusMeters, 10);
  assert.equal(highUncertainty.consecutiveFixCount, 1);

  const unavailable = evaluateRouteArrival({ ...trusted, accuracyMeters: 10, residentAccuracyMeters: null, distanceMeters: 10 });
  assert.equal(unavailable.residentPenaltyMeters, 10);
  assert.equal(unavailable.effectiveArrivalRadiusMeters, 10);
  assert.equal(unavailable.consecutiveFixCount, 1);
  assert.equal(evaluateRouteArrival({ ...trusted, accuracyMeters: 10, residentAccuracyMeters: null, distanceMeters: 10.001 }).consecutiveFixCount, 0);
});

test('three stationary but timestamp-distinct Android-cadence fixes validate arrival', () => {
  const first = evaluateRouteArrival({ ...trusted, accuracyMeters: 10, residentAccuracyMeters: 10, distanceMeters: 9 });
  assert.equal(first.consecutiveFixCount, 1);
  const second = evaluateRouteArrival({
    ...trusted,
    capturedAt: now + 4_000,
    nowMs: now + 5_000,
    accuracyMeters: 10,
    residentAccuracyMeters: 10,
    distanceMeters: 9,
    previousObservedAt: first.observedAt,
    previousLatitude: first.latitude,
    previousLongitude: first.longitude,
    previousAccuracyMeters: first.accuracyMeters,
    consecutiveFixCount: first.consecutiveFixCount,
  });
  assert.equal(second.arrived, false);
  assert.equal(second.consecutiveFixCount, 2);
  const third = evaluateRouteArrival({
    ...trusted,
    capturedAt: now + 9_000,
    nowMs: now + 10_000,
    accuracyMeters: 10,
    residentAccuracyMeters: 10,
    distanceMeters: 9,
    previousObservedAt: second.observedAt,
    previousLatitude: second.latitude,
    previousLongitude: second.longitude,
    previousAccuracyMeters: second.accuracyMeters,
    consecutiveFixCount: second.consecutiveFixCount,
  });
  assert.equal(third.arrived, true);
  assert.equal(third.consecutiveFixCount, 3);
});

test('stale, inaccurate, duplicate, inconsistent, and pre-dispatch fixes are rejected', () => {
  assert.equal(evaluateRouteArrival({ ...trusted, capturedAt: now - 10_001, distanceMeters: 0 }).accepted, false);
  assert.equal(evaluateRouteArrival({ ...trusted, accuracyMeters: 10.1, distanceMeters: 0 }).accepted, false);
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
    accuracyMeters: 10,
    residentAccuracyMeters: 100,
    distanceMeters: 10.001,
    consecutiveFixCount: 2,
  });
  assert.equal(result.accepted, true);
  assert.equal(result.resetConsecutive, true);
  assert.equal(result.consecutiveFixCount, 0);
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
