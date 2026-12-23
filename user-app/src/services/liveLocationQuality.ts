export type LiveLocationFix = {
  latitude: number;
  longitude: number;
  accuracyMeters?: number;
  capturedAt?: number;
};

const LIVE_FIX_QUALITY_HOLD_MS = 20_000;

function distanceMeters(a: LiveLocationFix, b: LiveLocationFix) {
  const toRadians = (value: number) => value * Math.PI / 180;
  const latitudeDelta = toRadians(b.latitude - a.latitude);
  const longitudeDelta = toRadians(b.longitude - a.longitude);
  const latitudeA = toRadians(a.latitude);
  const latitudeB = toRadians(b.latitude);
  const h = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(latitudeA) * Math.cos(latitudeB) * Math.sin(longitudeDelta / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * Keeps a fresh, materially better fix while the same provider briefly falls
 * back to a coarse network location. Coordinates and timestamps are never
 * altered: genuine movement outside the reported uncertainty is accepted.
 */
export function shouldAcceptLiveLocation(
  current: LiveLocationFix | null | undefined,
  incoming: LiveLocationFix,
  nowMs = Date.now(),
) {
  if (!current) return true;
  const currentCapturedAt = Number(current.capturedAt);
  const incomingCapturedAt = Number(incoming.capturedAt);
  if (Number.isFinite(currentCapturedAt) && Number.isFinite(incomingCapturedAt)
    && incomingCapturedAt < currentCapturedAt) return false;

  const currentAccuracy = Number(current.accuracyMeters);
  const incomingAccuracy = Number(incoming.accuracyMeters);
  if (incomingCapturedAt === currentCapturedAt) {
    return Number.isFinite(currentAccuracy) && Number.isFinite(incomingAccuracy)
      && incomingAccuracy < currentAccuracy;
  }
  if (![currentAccuracy, incomingAccuracy, currentCapturedAt].every(Number.isFinite)
    || currentAccuracy < 0 || incomingAccuracy < 0
    || nowMs - currentCapturedAt > LIVE_FIX_QUALITY_HOLD_MS) return true;

  const materiallyWorse = incomingAccuracy > currentAccuracy + 20
    && incomingAccuracy > currentAccuracy * 2;
  if (!materiallyWorse) return true;

  const uncertaintyMeters = Math.max(currentAccuracy, incomingAccuracy);
  return distanceMeters(current, incoming) > uncertaintyMeters;
}
