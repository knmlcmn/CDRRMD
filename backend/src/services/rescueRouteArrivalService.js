const MAX_OBSERVATION_AGE_MS = 20_000;
const MAX_FUTURE_SKEW_MS = 2_000;
const MAX_ACCURACY_METERS = 50;
const ARRIVAL_RADIUS_METERS = 25;
const RESIDENT_ACCURACY_PENALTY_CAP_METERS = 50;
const MIN_EFFECTIVE_ARRIVAL_RADIUS_METERS = 12;
const UNCERTAINTY_RADIUS_WEIGHT = 0.2;
const REQUIRED_CONSECUTIVE_FIXES = 1;
const CROSS_DEVICE_MAX_RESPONDER_ACCURACY_METERS = 20;
const CROSS_DEVICE_MAX_ARRIVAL_RADIUS_METERS = 30;

function parseCapturedAt(value) {
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return numeric;
  const parsed = Date.parse(String(value || ''));
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function resolveObservedAtMs({ nowMs, capturedAt, observationAgeMs }) {
  const ageWasSupplied = observationAgeMs !== null
    && observationAgeMs !== undefined
    && observationAgeMs !== '';
  if (ageWasSupplied) {
    const age = Number(observationAgeMs);
    return Number.isFinite(age) && age >= 0
      ? nowMs - age
      : Number.NaN;
  }
  return parseCapturedAt(capturedAt);
}

function evaluateRouteArrival({
  nowMs = Date.now(),
  capturedAt,
  observationAgeMs,
  accuracyMeters,
  distanceMeters,
  residentAccuracyMeters,
  acknowledgedAt,
  latitude,
  longitude,
}) {
  // Browser and handset wall clocks can differ even when the devices are
  // physically together. Prefer the sample age measured on the originating
  // device, then anchor it to server receipt time. Installed legacy clients
  // retain the timestamp path until they receive the OTA update.
  const observedAtMs = resolveObservedAtMs({ nowMs, capturedAt, observationAgeMs });
  const acknowledgedAtMs = Date.parse(String(acknowledgedAt || ''));
  const accuracy = Number(accuracyMeters);
  const distance = Number(distanceMeters);
  const residentAccuracy = residentAccuracyMeters === null || residentAccuracyMeters === undefined || residentAccuracyMeters === ''
    ? Number.NaN
    : Number(residentAccuracyMeters);
  const latitudeValue = Number(latitude);
  const longitudeValue = Number(longitude);
  const validCoordinates = Number.isFinite(latitudeValue) && latitudeValue >= -90 && latitudeValue <= 90
    && Number.isFinite(longitudeValue) && longitudeValue >= -180 && longitudeValue <= 180;
  const fresh = Number.isFinite(observedAtMs)
    && observedAtMs <= nowMs + MAX_FUTURE_SKEW_MS
    && observedAtMs >= nowMs - MAX_OBSERVATION_AGE_MS;
  const reasonablyAccurate = Number.isFinite(accuracy) && accuracy >= 0 && accuracy <= MAX_ACCURACY_METERS;
  const afterAcknowledgement = Number.isFinite(acknowledgedAtMs) && observedAtMs >= acknowledgedAtMs;

  if (!fresh || !reasonablyAccurate || !afterAcknowledgement || !Number.isFinite(distance) || distance < 0 || !validCoordinates) {
    return {
      accepted: false,
      arrived: false,
      resetConsecutive: false,
      reason: !fresh
        ? 'stale-or-future-fix'
        : !reasonablyAccurate
          ? 'grossly-inaccurate-fix'
          : !afterAcknowledgement
            ? 'pre-dispatch-fix'
            : 'invalid-fix',
    };
  }

  const residentPenaltyMeters = Number.isFinite(residentAccuracy) && residentAccuracy >= 0
    ? Math.min(residentAccuracy, RESIDENT_ACCURACY_PENALTY_CAP_METERS)
    : RESIDENT_ACCURACY_PENALTY_CAP_METERS;
  const combinedUncertaintyMeters = Math.hypot(accuracy, residentPenaltyMeters);
  // GPS accuracy is an estimate, not a physical separation. Keep the pickup
  // zone useful for realistic phone fixes while shrinking it conservatively as
  // uncertainty rises. The hard lower and upper bounds prevent either exact-
  // equality behavior or an unbounded arrival radius.
  const effectiveArrivalRadiusMeters = Math.min(
    ARRIVAL_RADIUS_METERS,
    Math.max(
      MIN_EFFECTIVE_ARRIVAL_RADIUS_METERS,
      ARRIVAL_RADIUS_METERS - combinedUncertaintyMeters * UNCERTAINTY_RADIUS_WEIGHT,
    ),
  );
  // A browser without satellite GPS can report a large accuracy radius even
  // when its raw coordinate is close to a navigation-quality handset fix.
  // Do not add that uncertainty to the arrival radius or substitute OSRM's
  // snapped coordinate. Permit only a small, absolute raw-coordinate margin
  // when the resident fix is explicitly coarse and the responder fix is
  // navigation quality. Every freshness, dispatch, and coordinate check above
  // still applies, and the hard cap never exceeds 30 metres.
  const boundedCrossDeviceTolerance = Number.isFinite(residentAccuracy)
    && residentAccuracy > MAX_ACCURACY_METERS
    && accuracy <= CROSS_DEVICE_MAX_RESPONDER_ACCURACY_METERS
    && distance <= CROSS_DEVICE_MAX_ARRIVAL_RADIUS_METERS;
  const insideArrivalZone = distance <= effectiveArrivalRadiusMeters || boundedCrossDeviceTolerance;
  const appliedArrivalRadiusMeters = boundedCrossDeviceTolerance
    ? CROSS_DEVICE_MAX_ARRIVAL_RADIUS_METERS
    : effectiveArrivalRadiusMeters;

  return {
    accepted: true,
    arrived: insideArrivalZone,
    resetConsecutive: !insideArrivalZone,
    reason: boundedCrossDeviceTolerance
      ? 'inside-bounded-cross-device-zone'
      : insideArrivalZone ? 'inside-bounded-arrival-zone' : 'outside-bounded-arrival-zone',
    observedAt: new Date(observedAtMs),
    latitude: latitudeValue,
    longitude: longitudeValue,
    accuracyMeters: accuracy,
    distanceMeters: distance,
    residentPenaltyMeters,
    combinedUncertaintyMeters,
    effectiveArrivalRadiusMeters: appliedArrivalRadiusMeters,
    boundedCrossDeviceTolerance,
    consecutiveFixCount: insideArrivalZone ? 1 : 0,
  };
}

module.exports = {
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
};
