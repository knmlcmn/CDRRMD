export type WebLocationFix = {
  latitude: number;
  longitude: number;
  accuracyMeters?: number;
  capturedAt?: number;
};

export const WEB_RESCUE_FIX_MAX_AGE_MS = 30_000;
export const WEB_RESCUE_FIX_MAX_ACCURACY_METERS = 100;
export const RESIDENT_RESCUE_PERFORMANCE_TARGETS_MS = {
  visualFeedback: 50,
  localCenterSelection: 25,
  routeMapPaint: 50,
} as const;

export function canReuseRescuePreviewLocation(
  fix: WebLocationFix | null | undefined,
  nowMs = Date.now(),
) {
  if (
    !fix
    || !Number.isFinite(fix.latitude)
    || fix.latitude < -90
    || fix.latitude > 90
    || !Number.isFinite(fix.longitude)
    || fix.longitude < -180
    || fix.longitude > 180
  ) return false;
  const accuracyMeters = Number(fix.accuracyMeters);
  const capturedAt = Number(fix.capturedAt);
  return Number.isFinite(accuracyMeters)
    && accuracyMeters >= 0
    && accuracyMeters <= WEB_RESCUE_FIX_MAX_ACCURACY_METERS
    && Number.isFinite(capturedAt)
    && capturedAt <= nowMs
    && nowMs - capturedAt <= WEB_RESCUE_FIX_MAX_AGE_MS;
}

// Kept for callers and tests that use the original web-specific name.
export const canReuseWebRescueLocation = canReuseRescuePreviewLocation;

export function loadRescueValidationConcurrently<TBarangay, TAreas>(
  loadBarangay: () => Promise<TBarangay>,
  loadAreas: () => Promise<TAreas>,
) {
  return Promise.all([loadBarangay(), loadAreas()]);
}

export function loadRescueSubmissionPreflightConcurrently<TBarangay, TAreas, TRoute, TSession>(
  loadBarangay: () => Promise<TBarangay>,
  loadAreas: () => Promise<TAreas>,
  loadRoute: () => Promise<TRoute>,
  loadCurrentSession: () => Promise<TSession>,
) {
  return Promise.all([loadBarangay(), loadAreas(), loadRoute(), loadCurrentSession()]);
}

export function waitForSubmissionFeedbackPaint() {
  return new Promise<void>((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => resolve());
      return;
    }
    setTimeout(resolve, 0);
  });
}
