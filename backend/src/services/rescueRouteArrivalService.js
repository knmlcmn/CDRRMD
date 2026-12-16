const MAX_OBSERVATION_AGE_MS = 20_000;
const MAX_FUTURE_SKEW_MS = 2_000;
const MAX_ACCURACY_METERS = 30;
const ARRIVAL_RADIUS_METERS = 20;
const RESIDENT_ACCURACY_PENALTY_CAP_METERS = 30;
const MIN_EFFECTIVE_ARRIVAL_RADIUS_METERS = 8;
const UNCERTAINTY_RADIUS_WEIGHT = 0.35;
const REQUIRED_CONSECUTIVE_FIXES = 3;
const MIN_SAMPLE_INTERVAL_MS = 3_000;
const MAX_SAMPLE_SEQUENCE_GAP_MS = 30_000;
const MAX_PLAUSIBLE_SPEED_METERS_PER_SECOND = 55;

function parseCapturedAt(value) {
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return numeric;
  const parsed = Date.parse(String(value || ''));
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function evaluateRouteArrival({
  nowMs = Date.now(),
  capturedAt,
  accuracyMeters,
  distanceMeters,
  residentAccuracyMeters,
  acknowledgedAt,
  latitude,
  longitude,
  previousObservedAt,
  previousLatitude,
  previousLongitude,
  previousAccuracyMeters,
  consecutiveFixCount = 0,
}) {
  const observedAtMs = parseCapturedAt(capturedAt);
  const acknowledgedAtMs = Date.parse(String(acknowledgedAt || ''));
  const accuracy = Number(accuracyMeters);
  const distance = Number(distanceMeters);
  const residentAccuracy = residentAccuracyMeters === null || residentAccuracyMeters === undefined || residentAccuracyMeters === ''
    ? Number.NaN
    : Number(residentAccuracyMeters);
  const latitudeValue = Number(latitude);
  const longitudeValue = Number(longitude);
  const previousAtMs = Date.parse(String(previousObservedAt || ''));
  const previousLatitudeValue = Number(previousLatitude);
  const previousLongitudeValue = Number(previousLongitude);
  const previousAccuracy = Number(previousAccuracyMeters);
  const fresh = Number.isFinite(observedAtMs)
    && observedAtMs <= nowMs + MAX_FUTURE_SKEW_MS
    && observedAtMs >= nowMs - MAX_OBSERVATION_AGE_MS;
  const accurate = Number.isFinite(accuracy) && accuracy >= 0 && accuracy <= MAX_ACCURACY_METERS;
  const afterAcknowledgement = Number.isFinite(acknowledgedAtMs) && observedAtMs >= acknowledgedAtMs;

  if (!fresh || !accurate || !afterAcknowledgement || !Number.isFinite(distance)
    || !Number.isFinite(latitudeValue) || !Number.isFinite(longitudeValue)) {
    return {
      accepted: false,
      arrived: false,
      // A weak or delayed observation is not positive arrival evidence, but
      // it must not erase good evidence from another active Android/Web
      // session. The bounded sequence gap below expires old evidence.
      resetConsecutive: false,
      reason: !fresh ? 'stale-or-future-fix' : !accurate ? 'inaccurate-fix' : !afterAcknowledgement ? 'pre-dispatch-fix' : 'invalid-fix',
    };
  }

  if (Number.isFinite(previousAtMs) && observedAtMs <= previousAtMs) {
    return { accepted: false, arrived: false, resetConsecutive: false, reason: 'duplicate-fix' };
  }
  if (Number.isFinite(previousAtMs) && observedAtMs - previousAtMs < MIN_SAMPLE_INTERVAL_MS) {
    return { accepted: false, arrived: false, resetConsecutive: false, reason: 'fix-too-soon' };
  }

  const sampleGapMs = Number.isFinite(previousAtMs) ? observedAtMs - previousAtMs : null;
  const sequenceExpired = Number.isFinite(sampleGapMs) && sampleGapMs > MAX_SAMPLE_SEQUENCE_GAP_MS;

  if (Number.isFinite(previousAtMs) && !sequenceExpired
    && Number.isFinite(previousLatitudeValue) && Number.isFinite(previousLongitudeValue)) {
    const elapsedSeconds = sampleGapMs / 1_000;
    const latitudeDeltaMeters = (latitudeValue - previousLatitudeValue) * 111_320;
    const longitudeScale = Math.cos(latitudeValue * Math.PI / 180);
    const longitudeDeltaMeters = (longitudeValue - previousLongitudeValue) * 111_320 * longitudeScale;
    const movementMeters = Math.hypot(latitudeDeltaMeters, longitudeDeltaMeters);
    const uncertaintyMeters = accuracy + (Number.isFinite(previousAccuracy) ? Math.max(0, previousAccuracy) : 0);
    const minimumMovementMeters = Math.max(0, movementMeters - uncertaintyMeters);
    if (minimumMovementMeters / elapsedSeconds > MAX_PLAUSIBLE_SPEED_METERS_PER_SECOND) {
      return { accepted: false, arrived: false, resetConsecutive: true, reason: 'inconsistent-fix' };
    }
  }

  const residentPenaltyMeters = Number.isFinite(residentAccuracy) && residentAccuracy >= 0
    ? Math.min(residentAccuracy, RESIDENT_ACCURACY_PENALTY_CAP_METERS)
    : RESIDENT_ACCURACY_PENALTY_CAP_METERS;
  const combinedUncertaintyMeters = Math.hypot(accuracy, residentPenaltyMeters);
  // This bounded RSS calculation is an operational confidence heuristic. GPS
  // accuracy values are estimates, so the effective radius is not a guaranteed
  // bound on the responder's or resident's physical distance.
  const effectiveArrivalRadiusMeters = Math.min(
    ARRIVAL_RADIUS_METERS,
    Math.max(
      MIN_EFFECTIVE_ARRIVAL_RADIUS_METERS,
      ARRIVAL_RADIUS_METERS - combinedUncertaintyMeters * UNCERTAINTY_RADIUS_WEIGHT,
    ),
  );
  const insideArrivalZone = distance <= effectiveArrivalRadiusMeters;
  const sequenceFixCount = sequenceExpired ? 0 : Math.max(0, Number(consecutiveFixCount) || 0);
  const nextConsecutiveFixCount = insideArrivalZone
    ? sequenceFixCount + 1
    : 0;

  return {
    accepted: true,
    arrived: nextConsecutiveFixCount >= REQUIRED_CONSECUTIVE_FIXES,
    resetConsecutive: !insideArrivalZone,
    reason: insideArrivalZone ? 'inside-confidence-adjusted-arrival-zone' : 'outside-confidence-adjusted-arrival-zone',
    observedAt: new Date(observedAtMs),
    latitude: latitudeValue,
    longitude: longitudeValue,
    accuracyMeters: accuracy,
    distanceMeters: distance,
    residentPenaltyMeters,
    combinedUncertaintyMeters,
    effectiveArrivalRadiusMeters,
    sequenceExpired,
    consecutiveFixCount: nextConsecutiveFixCount,
  };
}

module.exports = {
  ARRIVAL_RADIUS_METERS,
  MAX_ACCURACY_METERS,
  MAX_OBSERVATION_AGE_MS,
  MIN_EFFECTIVE_ARRIVAL_RADIUS_METERS,
  MAX_SAMPLE_SEQUENCE_GAP_MS,
  REQUIRED_CONSECUTIVE_FIXES,
  RESIDENT_ACCURACY_PENALTY_CAP_METERS,
  UNCERTAINTY_RADIUS_WEIGHT,
  evaluateRouteArrival,
};
