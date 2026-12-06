export type EvacuationCandidate = {
  id: string;
  barangay: string;
  latitude: number;
  longitude: number;
  capacity: number;
  evacuees: number;
  status: 'available' | 'full';
};

export type RankedEvacuationCandidate<T extends EvacuationCandidate> = {
  area: T;
  straightLineDistanceMeters: number;
};

const EARTH_RADIUS_METERS = 6_371_000;

export function normalizeBarangayName(value: unknown) {
  return String(value || '')
    .trim()
    .toLocaleLowerCase('en-US')
    .replace(/^(barangay|brgy\.?)\s+/i, '')
    .replace(/\s+/g, ' ');
}

export function geographicDistanceMeters(
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number },
) {
  const latitudeRadians = Math.PI / 180;
  const firstLatitude = from.latitude * latitudeRadians;
  const secondLatitude = to.latitude * latitudeRadians;
  const latitudeDelta = (to.latitude - from.latitude) * latitudeRadians;
  const longitudeDelta = (to.longitude - from.longitude) * latitudeRadians;
  const sinLatitude = Math.sin(latitudeDelta / 2);
  const sinLongitude = Math.sin(longitudeDelta / 2);
  const haversine = sinLatitude * sinLatitude
    + Math.cos(firstLatitude) * Math.cos(secondLatitude) * sinLongitude * sinLongitude;
  return 2 * EARTH_RADIUS_METERS * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

export function rankEligibleEvacuationCenters<T extends EvacuationCandidate>(
  origin: { latitude: number; longitude: number },
  areas: readonly T[],
  barangayName: string,
  peopleCount: number,
  shortlistSize = 3,
): RankedEvacuationCandidate<T>[] {
  const barangayKey = normalizeBarangayName(barangayName);
  if (!barangayKey || !Number.isFinite(origin.latitude) || !Number.isFinite(origin.longitude)) return [];
  const requiredSlots = Math.max(1, Math.floor(Number(peopleCount) || 1));
  const limit = Math.max(1, Math.floor(shortlistSize));
  const shortlist: RankedEvacuationCandidate<T>[] = [];
  const compare = (first: RankedEvacuationCandidate<T>, second: RankedEvacuationCandidate<T>) => (
    first.straightLineDistanceMeters - second.straightLineDistanceMeters
    || String(first.area.id).localeCompare(String(second.area.id))
  );

  for (const area of areas) {
    if (
      normalizeBarangayName(area.barangay) !== barangayKey
      || area.status === 'full'
      || !Number.isFinite(area.latitude)
      || !Number.isFinite(area.longitude)
      || area.latitude < -90
      || area.latitude > 90
      || area.longitude < -180
      || area.longitude > 180
      || !Number.isFinite(area.capacity)
      || !Number.isFinite(area.evacuees)
      || area.capacity - area.evacuees < requiredSlots
    ) continue;

    const candidate = {
      area,
      straightLineDistanceMeters: geographicDistanceMeters(origin, area),
    };
    let insertAt = shortlist.findIndex((existing) => compare(candidate, existing) < 0);
    if (insertAt < 0) insertAt = shortlist.length;
    if (insertAt < limit) shortlist.splice(insertAt, 0, candidate);
    if (shortlist.length > limit) shortlist.pop();
  }

  return shortlist;
}
