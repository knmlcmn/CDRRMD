const { rankReachableDestinations } = require('./roadRoutingService');
const { isSupportedBarangay } = require('./supportedBarangays');

const ROUTING_LOCK_ID = 880021;

function hasValidDestinationCoordinates(area) {
  const latitude = Number(area?.latitude);
  const longitude = Number(area?.longitude);
  return Number.isFinite(latitude) && latitude >= -90 && latitude <= 90
    && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180
    && latitude !== 0 && longitude !== 0;
}

async function lockEvacuationCapacity(client) {
  await client.query('SELECT pg_advisory_xact_lock($1)', [ROUTING_LOCK_ID]);
}

function reservationSummary(excludedReportParameter = '') {
  const exclusion = excludedReportParameter ? `AND id <> ${excludedReportParameter}` : '';
  return `
    SELECT evacuation_area_id,
           COALESCE(SUM(evacuees_reserved), 0)::int AS incoming_total
    FROM incident_reports
    WHERE report_type = 'rescue'
      AND evacuation_area_id IS NOT NULL
      AND status IN ('accepted', 'in_progress')
      AND evacuation_arrived_at IS NULL
      ${exclusion}
    GROUP BY evacuation_area_id`;
}

async function findNearestAvailableEvacuationArea(
  client,
  latitude,
  longitude,
  {
    preferredAreaId = null,
    requirePreferredArea = false,
    requiredSlots = 1,
    excludeReportId = null,
    barangayName = null,
    allowOtherBarangays = false,
  } = {},
) {
  const candidates = await findAvailableEvacuationAreaCandidates(client, latitude, longitude, {
    preferredAreaId,
    requirePreferredArea,
    requiredSlots,
    excludeReportId,
    barangayName,
    allowOtherBarangays,
  });
  return candidates?.[0] || null;
}

async function findPreferredOrAvailableEvacuationAreaCandidates(
  client,
  latitude,
  longitude,
  options = {},
) {
  const preferredAreaId = Number(options.preferredAreaId);
  if (Number.isSafeInteger(preferredAreaId) && preferredAreaId > 0) {
    const preferred = await findAvailableEvacuationAreaCandidates(client, latitude, longitude, {
      ...options,
      preferredAreaId,
      requirePreferredArea: true,
    });
    if (preferred.length) return preferred;
  }

  return findAvailableEvacuationAreaCandidates(client, latitude, longitude, {
    ...options,
    preferredAreaId: null,
    requirePreferredArea: false,
  });
}

async function findAvailableEvacuationAreaCandidates(
  client,
  latitude,
  longitude,
  {
    preferredAreaId = null,
    requirePreferredArea = false,
    requiredSlots = 1,
    excludeReportId = null,
    barangayName = null,
    allowOtherBarangays = false,
  } = {},
) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return [];

  const excludedId = Number(excludeReportId);
  const excludesReport = Number.isSafeInteger(excludedId) && excludedId > 0;
  const summarySql = reservationSummary(excludesReport ? '$2' : '');
  const preferredId = Number(preferredAreaId);
  let eligiblePreferred = null;
  const requiredBarangay = String(barangayName || '').trim();
  if (!requiredBarangay) return [];

  if (Number.isSafeInteger(preferredId) && preferredId > 0) {
    const preferred = await client.query(
      `SELECT ea.id, ea.name, ea.barangay, ea.latitude, ea.longitude, ea.capacity,
              (ea.evacuees + COALESCE(stats.incoming_total, 0))::int AS total_evacuees
       FROM evacuation_areas ea
       LEFT JOIN (${summarySql}) stats ON stats.evacuation_area_id = ea.id
       WHERE ea.id = $1 AND ea.is_active = TRUE
         ${allowOtherBarangays ? '' : `AND LOWER(ea.barangay) = LOWER($${excludesReport ? 3 : 2})`}
         AND ea.latitude BETWEEN -90 AND 90 AND ea.latitude <> 0
         AND ea.longitude BETWEEN -180 AND 180 AND ea.longitude <> 0
       LIMIT 1`,
      allowOtherBarangays
        ? (excludesReport ? [preferredId, excludedId] : [preferredId])
        : (excludesReport ? [preferredId, excludedId, requiredBarangay] : [preferredId, requiredBarangay]),
    );
    const area = preferred.rows[0];
    if (area && (!allowOtherBarangays || isSupportedBarangay(area.barangay))
      && Number(area.total_evacuees) + requiredSlots <= Number(area.capacity)) {
      eligiblePreferred = area;
    }
    if (requirePreferredArea) {
      if (!eligiblePreferred) return [];
      const reachable = await rankReachableDestinations(
        { latitude, longitude },
        [{ ...eligiblePreferred, latitude: Number(eligiblePreferred.latitude), longitude: Number(eligiblePreferred.longitude) }],
      );
      return Array.isArray(reachable) && reachable.length ? [eligiblePreferred] : [];
    }
  } else if (requirePreferredArea) {
    return [];
  }

  const availableSummarySql = reservationSummary(excludesReport ? '$2' : '');
  const available = await client.query(
    `SELECT ea.id, ea.name, ea.barangay, ea.latitude, ea.longitude, ea.capacity,
            (ea.evacuees + COALESCE(stats.incoming_total, 0))::int AS total_evacuees
     FROM evacuation_areas ea
     LEFT JOIN (${availableSummarySql}) stats ON stats.evacuation_area_id = ea.id
     WHERE ea.is_active = TRUE
       AND ea.latitude IS NOT NULL
       AND ea.longitude IS NOT NULL
       AND ea.latitude BETWEEN -90 AND 90 AND ea.latitude <> 0
       AND ea.longitude BETWEEN -180 AND 180 AND ea.longitude <> 0
       ${allowOtherBarangays ? '' : `AND LOWER(ea.barangay) = LOWER($${excludesReport ? 3 : 2})`}
       AND (ea.evacuees + COALESCE(stats.incoming_total, 0) + $1) <= ea.capacity
     ORDER BY ea.id`,
    allowOtherBarangays
      ? (excludesReport ? [requiredSlots, excludedId] : [requiredSlots])
      : (excludesReport ? [requiredSlots, excludedId, requiredBarangay] : [requiredSlots, requiredBarangay]),
  );
  let candidateRows = allowOtherBarangays
    ? available.rows.filter((area) => isSupportedBarangay(area.barangay))
    : available.rows;
  candidateRows = candidateRows.filter((area) => Number(area.id) !== Number(eligiblePreferred?.id));
  const destinations = eligiblePreferred ? [eligiblePreferred, ...candidateRows] : candidateRows;
  const routed = await rankReachableDestinations(
    { latitude, longitude },
    destinations.map((area) => ({
      ...area,
      latitude: Number(area.latitude),
      longitude: Number(area.longitude),
    })),
  );
  if (!Array.isArray(routed)) return [];
  const reachablePreferred = eligiblePreferred
    ? routed.find((candidate) => Number(candidate.destination.id) === Number(eligiblePreferred.id))
    : null;
  const ranked = routed
    .filter((candidate) => Number(candidate.destination.id) !== Number(eligiblePreferred?.id))
    .map((candidate) => candidate.destination);
  return reachablePreferred ? [reachablePreferred.destination, ...ranked] : ranked;
}

async function revalidateEvacuationAreaCandidates(
  client,
  candidates,
  { requiredSlots = 1, excludeReportId = null, barangayName = null, allowOtherBarangays = false } = {},
) {
  const candidateIds = candidates
    .map((area) => Number(area?.id))
    .filter((id) => Number.isSafeInteger(id) && id > 0);
  if (!candidateIds.length) return null;
  await lockEvacuationCapacity(client);
  for (const id of candidateIds) {
    const area = await evacuationAreaStillHasCapacity(client, id, {
      requiredSlots,
      excludeReportId,
      barangayName,
      allowOtherBarangays,
      capacityLockHeld: true,
    });
    if (area) return area;
  }
  return null;
}

async function evacuationAreaStillHasCapacity(
  client,
  evacuationAreaId,
  { requiredSlots = 1, excludeReportId = null, barangayName = null, allowOtherBarangays = false, capacityLockHeld = false } = {},
) {
  const id = Number(evacuationAreaId);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  if (!capacityLockHeld) await lockEvacuationCapacity(client);
  const slots = Math.max(1, Number(requiredSlots || 1));
  const excludedId = Number(excludeReportId);
  const excludesReport = Number.isSafeInteger(excludedId) && excludedId > 0;
  const summarySql = reservationSummary(excludesReport ? '$2' : '');
  const slotsParameter = excludesReport ? '$3' : '$2';
  const requiredBarangay = String(barangayName || '').trim();
  if (!requiredBarangay) return null;
  const barangayParameter = excludesReport ? '$4' : '$3';

  const result = await client.query(
    `SELECT ea.id, ea.name, ea.barangay, ea.latitude, ea.longitude, ea.capacity,
            (ea.evacuees + COALESCE(stats.incoming_total, 0))::int AS total_evacuees
     FROM evacuation_areas ea
     LEFT JOIN (${summarySql}) stats ON stats.evacuation_area_id = ea.id
     WHERE ea.id = $1 AND ea.is_active = TRUE
       AND ea.latitude BETWEEN -90 AND 90 AND ea.latitude <> 0
       AND ea.longitude BETWEEN -180 AND 180 AND ea.longitude <> 0
       ${allowOtherBarangays ? '' : `AND LOWER(ea.barangay) = LOWER(${barangayParameter})`}
       AND (ea.evacuees + COALESCE(stats.incoming_total, 0) + ${slotsParameter}) <= ea.capacity
     LIMIT 1`,
    allowOtherBarangays
      ? (excludesReport ? [id, excludedId, slots] : [id, slots])
      : (excludesReport ? [id, excludedId, slots, requiredBarangay] : [id, slots, requiredBarangay]),
  );
  const area = result.rows[0] || null;
  return hasValidDestinationCoordinates(area)
    && (!allowOtherBarangays || isSupportedBarangay(area.barangay)) ? area : null;
}

module.exports = {
  evacuationAreaStillHasCapacity,
  findAvailableEvacuationAreaCandidates,
  findPreferredOrAvailableEvacuationAreaCandidates,
  findNearestAvailableEvacuationArea,
  hasValidDestinationCoordinates,
  lockEvacuationCapacity,
  revalidateEvacuationAreaCandidates,
};
