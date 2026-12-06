type Coordinate = { latitude: number; longitude: number };

type OsrmRoute = {
  distanceKm: number;
  etaMinutes: number;
  routeCoordinates: Coordinate[];
};

export type RoadRouteDestination = Coordinate & { id: string };

export type BestRoadRoute = OsrmRoute & {
  destinationId: string;
};

const OSRM_BASE_URL = 'https://router.project-osrm.org';
const MAX_ROAD_SNAP_DISTANCE_METERS = 750;
const ROUTING_TIMEOUT_MS = 12_000;

type OsrmWaypoint = {
  distance?: number;
};

function isPracticalRoadSnap(waypoint: OsrmWaypoint | undefined) {
  const distance = Number(waypoint?.distance);
  return Number.isFinite(distance) && distance <= MAX_ROAD_SNAP_DISTANCE_METERS;
}

function isUnreachableRouteError(error: unknown) {
  const message = String((error as { message?: string })?.message || '');
  return message === 'No route' || message === 'Route geometry unavailable';
}

async function fetchRoutingResponse(url: string, externalSignal?: AbortSignal) {
  const controller = new AbortController();
  const abortFromExternalSignal = () => controller.abort();
  if (externalSignal?.aborted) controller.abort();
  externalSignal?.addEventListener('abort', abortFromExternalSignal, { once: true });
  const timeout = setTimeout(() => controller.abort(), ROUTING_TIMEOUT_MS);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timeout);
    externalSignal?.removeEventListener('abort', abortFromExternalSignal);
  }
}

export async function fetchRoadRoute(
  from: Coordinate,
  to: Coordinate,
  includeGeometry: boolean,
  minEtaMinutes = 1,
  signal?: AbortSignal,
): Promise<OsrmRoute> {
  // Geometry is optional so screens can request lighter responses when paths are not needed.
  const geometryParams = includeGeometry ? 'overview=full&geometries=geojson' : 'overview=false';
  const url =
    `${OSRM_BASE_URL}/route/v1/driving/${from.longitude},${from.latitude};` +
    `${to.longitude},${to.latitude}?${geometryParams}&alternatives=false&steps=false`;

  const response = await fetchRoutingResponse(url, signal);
  if (!response.ok) {
    throw new Error(`OSRM ${response.status}`);
  }

  const data = (await response.json()) as {
    routes?: Array<{ distance?: number; duration?: number; geometry?: { coordinates?: number[][] } }>;
    waypoints?: OsrmWaypoint[];
  };

  const route = data.routes?.[0];
  if (
    !route ||
    !Number.isFinite(Number(route.distance)) ||
    !Number.isFinite(Number(route.duration)) ||
    !isPracticalRoadSnap(data.waypoints?.[0]) ||
    !isPracticalRoadSnap(data.waypoints?.[1])
  ) {
    throw new Error('No route');
  }

  const coordinates = route.geometry?.coordinates ?? [];
  if (includeGeometry && coordinates.length < 2) {
    throw new Error('Route geometry unavailable');
  }
  return {
    distanceKm: Number(route.distance) / 1000,
    // Clamp ETA to avoid 0-minute outputs on very short paths.
    etaMinutes: Math.max(minEtaMinutes, Math.round(Number(route.duration) / 60)),
    routeCoordinates: coordinates.map(([longitude, latitude]) => ({ latitude, longitude })),
  };
}

export async function fetchBestRoadRoute(
  from: Coordinate,
  destinations: RoadRouteDestination[],
  minEtaMinutes = 1,
  signal?: AbortSignal,
): Promise<BestRoadRoute | null> {
  if (destinations.length === 0) {
    return null;
  }

  // Jurisdiction and capacity checks commonly leave one eligible center.
  // Request its geometry directly instead of paying for a redundant table call.
  if (destinations.length === 1) {
    const destination = destinations[0];
    try {
      const route = await fetchRoadRoute(from, destination, true, minEtaMinutes, signal);
      return { ...route, destinationId: destination.id };
    } catch (error) {
      if (isUnreachableRouteError(error)) return null;
      throw error;
    }
  }

  const coordinates = [from, ...destinations]
    .map((point) => `${point.longitude},${point.latitude}`)
    .join(';');
  const destinationIndexes = destinations.map((_, index) => index + 1).join(';');
  const url =
    `${OSRM_BASE_URL}/table/v1/driving/${coordinates}` +
    `?sources=0&destinations=${destinationIndexes}&annotations=distance,duration`;

  const response = await fetchRoutingResponse(url, signal);
  if (!response.ok) {
    throw new Error(`OSRM table ${response.status}`);
  }

  const data = (await response.json()) as {
    code?: string;
    distances?: Array<Array<number | null>>;
    durations?: Array<Array<number | null>>;
    sources?: OsrmWaypoint[];
    destinations?: OsrmWaypoint[];
  };

  if (data.code !== 'Ok' || !isPracticalRoadSnap(data.sources?.[0])) {
    return null;
  }

  const roadDistances = data.distances?.[0] || [];
  const roadDurations = data.durations?.[0] || [];
  const reachable = destinations
    .map((destination, index) => {
      const rawDistance = roadDistances[index];
      const rawDuration = roadDurations[index];
      return {
        destination,
        distanceMeters: rawDistance === null || rawDistance === undefined ? Number.NaN : Number(rawDistance),
        durationSeconds: rawDuration === null || rawDuration === undefined ? Number.NaN : Number(rawDuration),
        waypoint: data.destinations?.[index],
      };
    })
    .filter(
      (candidate) =>
        Number.isFinite(candidate.distanceMeters) &&
        candidate.distanceMeters >= 0 &&
        Number.isFinite(candidate.durationSeconds) &&
        candidate.durationSeconds >= 0 &&
        isPracticalRoadSnap(candidate.waypoint),
    )
    .sort(
      (first, second) =>
        first.distanceMeters - second.distanceMeters ||
        first.durationSeconds - second.durationSeconds,
    );

  // If the shortest table candidate has unusable geometry, continue through
  // the already-ranked candidates without repeating the table request.
  for (const candidate of reachable) {
    try {
      const route = await fetchRoadRoute(from, candidate.destination, true, minEtaMinutes, signal);
      return { ...route, destinationId: candidate.destination.id };
    } catch (error) {
      if (!isUnreachableRouteError(error)) throw error;
    }
  }
  return null;
}
