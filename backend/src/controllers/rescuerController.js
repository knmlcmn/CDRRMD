const bcrypt = require('bcryptjs');
const pool = require('../config/db');
const { httpError } = require('../utils/httpError');
const { isSupportedBarangay } = require('../services/supportedBarangays');
const {
  evacuationAreaStillHasCapacity,
  findAvailableEvacuationAreaCandidates,
  revalidateEvacuationAreaCandidates,
} = require('../services/evacuationRoutingService');
const { loadHardwareSensorSnapshot } = require('../services/hardwareSensorService');
const { listVisibleLiveRescuers } = require('../services/rescuerPresenceService');
const {
  REQUIRED_SAMPLES,
  evaluatePickupObservation,
} = require('../services/pickupInferenceService');

function requireRole(req, role) {
  if (req.user?.role !== role) {
    throw httpError(403, `${role === 'admin' ? 'Admin' : 'CDRRMD Rescuer'} access required.`);
  }
}

function responseScope(req) {
  if (req.user?.role === 'rescuer') return { dispatchType: 'cddrmd_backup', barangayName: null };
  if (req.user?.role === 'barangay_rescuer') {
    const barangayName = String(req.user?.barangayName || '').trim();
    if (!barangayName) throw httpError(403, 'No barangay assigned to this responder account.');
    return { dispatchType: 'barangay_responder', barangayName };
  }
  throw httpError(403, 'Rescuer access required.');
}

function normalizeAccount(payload) {
  return {
    username: String(payload?.username || '').trim(),
    email: String(payload?.email || '').trim().toLowerCase(),
    password: String(payload?.password || ''),
    firstName: String(payload?.firstName || '').trim() || null,
    lastName: String(payload?.lastName || '').trim() || null,
    address: String(payload?.address || '').trim() || null,
    contactNumber: String(payload?.contactNumber || '').trim() || null,
  };
}

function normalizeManagedRole(value) {
  return value === 'barangay_rescuer' ? 'barangay_rescuer' : 'rescuer';
}

function managedAccountBarangayScope(req) {
  if (!['admin', 'barangay'].includes(req.user?.role)) {
    throw httpError(403, 'Admin or barangay access required.');
  }
  if (req.user.role === 'admin') return null;
  const barangayName = String(req.user.barangayName || '').trim();
  if (!barangayName) throw httpError(403, 'No barangay is assigned to this account.');
  return barangayName;
}

function accountPrefix(role) {
  return role === 'barangay_rescuer' ? 'BRS' : 'RSC';
}

function distanceMeters(fromLatitude, fromLongitude, toLatitude, toLongitude) {
  const earthRadiusMeters = 6371000;
  const toRadians = (value) => value * Math.PI / 180;
  const latitudeDelta = toRadians(toLatitude - fromLatitude);
  const longitudeDelta = toRadians(toLongitude - fromLongitude);
  const startLatitude = toRadians(fromLatitude);
  const endLatitude = toRadians(toLatitude);
  const haversine = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(startLatitude) * Math.cos(endLatitude) * Math.sin(longitudeDelta / 2) ** 2;
  return earthRadiusMeters * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

async function listAccounts(req, res) {
  if (!['admin', 'barangay', 'rescuer', 'barangay_rescuer'].includes(req.user?.role)) {
    throw httpError(403, 'Rescuer access required.');
  }
  const listedRole = req.user.role === 'admin'
    ? normalizeManagedRole(req.query?.role)
    : ['barangay', 'barangay_rescuer'].includes(req.user.role) ? 'barangay_rescuer' : 'rescuer';
  const prefix = accountPrefix(listedRole);
  const barangayScope = ['barangay', 'barangay_rescuer'].includes(req.user.role)
    ? String(req.user.barangayName || '').trim()
    : null;
  if (['barangay', 'barangay_rescuer'].includes(req.user.role) && !barangayScope) {
    throw httpError(403, 'No barangay is assigned to this account.');
  }
  const { rows } = await pool.query(
    `SELECT u.id,
            CONCAT($2::text, '-', EXTRACT(YEAR FROM u.created_at)::text, '-', LPAD(u.id::text, 5, '0')) AS rescuer_id,
            u.username, u.email, u.first_name, u.last_name, u.address, u.contact_number, u.barangay_name,
            u.current_latitude, u.current_longitude, u.location_updated_at,
            u.created_at, u.last_login,
            (COALESCE(u.is_active, FALSE) AND u.last_seen_at >= NOW() - INTERVAL '45 seconds') AS is_online,
            (u.id = $1) AS is_self,
            NOT EXISTS (
              SELECT 1 FROM backup_requests br
              WHERE br.assigned_rescuer_id = u.id AND br.arrived_at IS NULL AND br.declined_at IS NULL
            ) AS is_available
     FROM users u
     WHERE u.role = $3 AND COALESCE(u.is_archived, FALSE) = FALSE
       AND ($4::text IS NULL OR LOWER(u.barangay_name) = LOWER($4))
     ORDER BY (u.id = $1) DESC, LOWER(u.last_name) NULLS LAST, LOWER(u.first_name) NULLS LAST, u.id`,
    [req.user.userId, prefix, listedRole, barangayScope],
  );
  return res.json(rows);
}

async function listLiveLocations(req, res) {
  return res.json(await listVisibleLiveRescuers(req.user));
}

async function listArchivedAccounts(req, res) {
  requireRole(req, 'admin');
  const listedRole = normalizeManagedRole(req.query?.role);
  const prefix = accountPrefix(listedRole);
  const { rows } = await pool.query(
    `SELECT u.id,
            CONCAT($1::text, '-', EXTRACT(YEAR FROM u.created_at)::text, '-', LPAD(u.id::text, 5, '0')) AS rescuer_id,
            u.username, u.email, u.first_name, u.last_name, u.address, u.contact_number, u.barangay_name,
            u.created_at, u.last_login, u.archived_at
     FROM users u
     WHERE u.role = $2 AND COALESCE(u.is_archived, FALSE) = TRUE
     ORDER BY u.archived_at DESC, u.id DESC`,
    [prefix, listedRole],
  );
  return res.json(rows);
}

async function createAccount(req, res) {
  if (!['admin', 'barangay'].includes(req.user?.role)) {
    throw httpError(403, 'Admin or barangay access required.');
  }
  const account = normalizeAccount(req.body);
  const role = req.user.role === 'barangay'
    ? 'barangay_rescuer'
    : normalizeManagedRole(req.body?.role);
  const barangayName = role === 'barangay_rescuer'
    ? String(req.user.role === 'barangay' ? req.user.barangayName : req.body?.barangayName || '').trim()
    : null;
  if (!account.username || !account.email.includes('@') || account.password.length < 6) {
    throw httpError(400, 'Username, a valid email, and a password of at least 6 characters are required.');
  }
  if (role === 'barangay_rescuer' && !isSupportedBarangay(barangayName)) {
    throw httpError(400, 'Select a valid barangay for this rescuer.');
  }
  const duplicate = await pool.query(
    'SELECT id FROM users WHERE LOWER(email) = LOWER($1) OR LOWER(username) = LOWER($2) LIMIT 1',
    [account.email, account.username],
  );
  if (duplicate.rows[0]) throw httpError(409, 'Email or username is already in use.');

  const passwordHash = await bcrypt.hash(account.password, 10);
  const { rows } = await pool.query(
    `INSERT INTO users (username, email, first_name, last_name, address, contact_number, password_hash, role, barangay_name)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id,
       CONCAT(CASE WHEN role = 'barangay_rescuer' THEN 'BRS' ELSE 'RSC' END, '-', EXTRACT(YEAR FROM created_at)::text, '-', LPAD(id::text, 5, '0')) AS rescuer_id,
       username, email, first_name, last_name, address, contact_number, barangay_name, created_at`,
    [account.username, account.email, account.firstName, account.lastName, account.address, account.contactNumber, passwordHash, role, barangayName],
  );
  return res.status(201).json(rows[0]);
}

async function updateAccount(req, res) {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw httpError(400, 'Invalid rescuer ID.');
  const barangayScope = managedAccountBarangayScope(req);
  const existingResult = await pool.query(
    `SELECT role, barangay_name FROM users
     WHERE id = $1 AND role IN ('rescuer', 'barangay_rescuer') AND COALESCE(is_archived, FALSE) = FALSE
       AND ($2::text IS NULL OR (role = 'barangay_rescuer' AND LOWER(barangay_name) = LOWER($2)))
     LIMIT 1`,
    [id, barangayScope],
  );
  const existing = existingResult.rows[0];
  if (!existing) throw httpError(404, 'Rescuer account not found.');
  const account = normalizeAccount(req.body);
  if (!account.username || !account.email.includes('@')) {
    throw httpError(400, 'Username and a valid email are required.');
  }
  const duplicate = await pool.query(
    'SELECT id FROM users WHERE (LOWER(email) = LOWER($1) OR LOWER(username) = LOWER($2)) AND id <> $3 LIMIT 1',
    [account.email, account.username, id],
  );
  if (duplicate.rows[0]) throw httpError(409, 'Email or username is already in use.');
  if (account.password && account.password.length < 6) throw httpError(400, 'Password must be at least 6 characters.');
  const barangayName = existing.role === 'barangay_rescuer'
    ? String(barangayScope || req.body?.barangayName || existing.barangay_name || '').trim()
    : null;
  if (existing.role === 'barangay_rescuer' && !isSupportedBarangay(barangayName)) {
    throw httpError(400, 'Select a valid barangay for this rescuer.');
  }
  const passwordHash = account.password ? await bcrypt.hash(account.password, 10) : null;
  const { rows } = await pool.query(
    `UPDATE users SET username = $1, email = $2, first_name = $3, last_name = $4,
       address = $5, contact_number = $6, password_hash = COALESCE($7, password_hash), barangay_name = $8
     WHERE id = $9 AND role = $10 AND COALESCE(is_archived, FALSE) = FALSE
       AND ($11::text IS NULL OR (role = 'barangay_rescuer' AND LOWER(barangay_name) = LOWER($11)))
     RETURNING id,
       CONCAT(CASE WHEN role = 'barangay_rescuer' THEN 'BRS' ELSE 'RSC' END, '-', EXTRACT(YEAR FROM created_at)::text, '-', LPAD(id::text, 5, '0')) AS rescuer_id,
       username, email, first_name, last_name, address, contact_number, barangay_name, created_at`,
    [account.username, account.email, account.firstName, account.lastName, account.address, account.contactNumber, passwordHash, barangayName, id, existing.role, barangayScope],
  );
  if (!rows[0]) throw httpError(404, 'Rescuer account not found.');
  return res.json(rows[0]);
}

async function archiveAccount(req, res) {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw httpError(400, 'Invalid rescuer ID.');
  const barangayScope = managedAccountBarangayScope(req);
  const managedAccount = await pool.query(
    `SELECT id FROM users
     WHERE id = $1
       AND role IN ('rescuer', 'barangay_rescuer')
       AND COALESCE(is_archived, FALSE) = FALSE
       AND ($2::text IS NULL OR (role = 'barangay_rescuer' AND LOWER(barangay_name) = LOWER($2)))
     LIMIT 1`,
    [id, barangayScope],
  );
  if (!managedAccount.rows[0]) throw httpError(404, 'Rescuer account not found.');
  const active = await pool.query(
    'SELECT id FROM backup_requests WHERE assigned_rescuer_id = $1 AND arrived_at IS NULL AND declined_at IS NULL LIMIT 1',
    [id],
  );
  if (active.rows[0]) throw httpError(409, 'This rescuer still has an active incident assignment.');
  const { rows } = await pool.query(
    `UPDATE users SET is_archived = TRUE, archived_at = NOW(), archived_by = $2, is_active = FALSE
     WHERE id = $1
       AND role IN ('rescuer', 'barangay_rescuer')
       AND COALESCE(is_archived, FALSE) = FALSE
       AND ($3::text IS NULL OR (role = 'barangay_rescuer' AND LOWER(barangay_name) = LOWER($3)))
     RETURNING id`,
    [id, req.user.userId, barangayScope],
  );
  if (!rows[0]) throw httpError(404, 'Rescuer account not found.');
  return res.status(204).send();
}

async function restoreAccount(req, res) {
  requireRole(req, 'admin');
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw httpError(400, 'Invalid rescuer ID.');
  const { rows } = await pool.query(
    `UPDATE users SET is_archived = FALSE, archived_at = NULL, archived_by = NULL
     WHERE id = $1 AND role IN ('rescuer', 'barangay_rescuer') AND COALESCE(is_archived, FALSE) = TRUE
     RETURNING id`,
    [id],
  );
  if (!rows[0]) throw httpError(404, 'Archived rescuer account not found.');
  return res.json(rows[0]);
}

async function permanentlyDeleteAccount(req, res) {
  requireRole(req, 'admin');
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw httpError(400, 'Invalid rescuer ID.');
  const { rows } = await pool.query(
    `DELETE FROM users
     WHERE id = $1 AND role IN ('rescuer', 'barangay_rescuer') AND COALESCE(is_archived, FALSE) = TRUE
     RETURNING id`,
    [id],
  );
  if (!rows[0]) throw httpError(404, 'Archived rescuer account not found.');
  return res.status(204).send();
}

async function listMyIncidents(req, res) {
  const scope = responseScope(req);
  const { rows } = await pool.query(
    `SELECT br.id AS backup_request_id, br.created_at AS backup_requested_at,
            br.acknowledged_at, br.assigned_at, br.responder_acknowledged_at, br.picked_up_at,
            ir.id, ir.report_code, ir.report_type, ir.incident_type, ir.status,
            ir.location,
            ir.latitude AS reported_latitude, ir.longitude AS reported_longitude,
            ir.latitude AS latitude,
            ir.longitude AS longitude,
            reporter.location_updated_at AS resident_location_updated_at,
            ir.notes, ir.estimated_people, ir.evacuees_reserved, ir.outside_normal_service_area,
            ir.assigned_barangay, ir.evacuation_area_id, ir.evacuation_area_name,
            ea.latitude AS evacuation_latitude, ea.longitude AS evacuation_longitude,
            NULLIF(TRIM(CONCAT_WS(' ', reporter.first_name, reporter.last_name)), '') AS reporter_name,
            reporter.contact_number AS reporter_contact
     FROM backup_requests br
     JOIN incident_reports ir ON ir.id = br.report_id
     LEFT JOIN evacuation_areas ea ON ea.id = ir.evacuation_area_id
     LEFT JOIN users reporter ON reporter.id = ir.reported_by
     WHERE br.assigned_rescuer_id = $1
       AND br.dispatch_type = $2
       AND ($3::text IS NULL OR LOWER(ir.assigned_barangay) = LOWER($3))
       AND br.arrived_at IS NULL
       AND br.declined_at IS NULL
       AND ir.status IN ('pending', 'accepted', 'in_progress')
     ORDER BY br.assigned_at, br.id`,
    [req.user.userId, scope.dispatchType, scope.barangayName],
  );
  return res.json(rows);
}

async function findMyIncidentHistory(req, currentWeekOnly) {
  const scope = responseScope(req);
  const { rows } = await pool.query(
    `SELECT br.id AS backup_request_id, br.created_at AS backup_requested_at,
            br.assigned_at, br.picked_up_at, br.arrived_at,
            ir.id, ir.report_code, ir.incident_type, ir.status, ir.location,
            ir.assigned_barangay, ir.evacuation_area_name,
            NULLIF(TRIM(CONCAT_WS(' ', reporter.first_name, reporter.last_name)), '') AS reporter_name
     FROM backup_requests br
     JOIN incident_reports ir ON ir.id = br.report_id
     LEFT JOIN users reporter ON reporter.id = ir.reported_by
     WHERE br.assigned_rescuer_id = $1
       AND br.dispatch_type = $2
       AND ($3::text IS NULL OR LOWER(ir.assigned_barangay) = LOWER($3))
       AND br.arrived_at IS NOT NULL
       AND ir.status = 'resolved'
       ${currentWeekOnly ? "AND br.arrived_at >= (date_trunc('week', NOW() AT TIME ZONE 'Asia/Manila') AT TIME ZONE 'Asia/Manila')" : ''}
     ORDER BY br.arrived_at DESC, br.id DESC
    `,
    [req.user.userId, scope.dispatchType, scope.barangayName],
  );
  return rows;
}

async function listMyIncidentHistory(req, res) {
  const rows = await findMyIncidentHistory(req, true);
  return res.json(rows);
}

async function listMyCompleteIncidentHistory(req, res) {
  const rows = await findMyIncidentHistory(req, false);
  return res.json(rows);
}

// Retained for backward compatibility with installed app bundles that still
// request this endpoint. The current flood-monitoring screen uses the live,
// jurisdiction-scoped hardware sensor feed below.
async function listFloodReports(req, res) {
  const scope = responseScope(req);
  const { rows } = await pool.query(
    `SELECT ir.id, ir.report_code, ir.location, ir.water_level, ir.status,
            ir.assigned_barangay, ir.created_at, ir.updated_at,
            NULLIF(TRIM(CONCAT_WS(' ', reporter.first_name, reporter.last_name)), '') AS reporter_name,
            reporter.contact_number
     FROM incident_reports ir
     LEFT JOIN users reporter ON reporter.id = ir.reported_by
     WHERE ir.report_type = 'flood'
       AND ir.status <> 'resolved'
       AND ($1::text IS NULL OR LOWER(ir.assigned_barangay) = LOWER($1))
     ORDER BY ir.created_at DESC
     LIMIT 200`,
    [scope.barangayName],
  );
  return res.json(rows);
}

const FLOOD_REPORT_PAGE_SIZE = 10;

async function listFloodReportLogs(req, res) {
  const scope = responseScope(req);
  const view = req.query?.view === 'history' ? 'history' : 'today';
  const page = Math.max(1, Number.parseInt(String(req.query?.page || '1'), 10) || 1);
  const offset = (page - 1) * FLOOD_REPORT_PAGE_SIZE;
  const dateComparison = view === 'history' ? '<' : '=';
  const { rows } = await pool.query(
    `SELECT e.id, e.barangay_name, e.level, e.water_level_percentage,
            COALESCE(
              e.distance_cm,
              GREATEST(2, LEAST(20, 20 - (e.water_level_percentage * 0.18)))
            ) AS distance_cm,
            e.created_at,
            COUNT(*) OVER() AS total_count
     FROM flood_sensor_alert_events e
     WHERE ($1::text IS NULL OR LOWER(e.barangay_name) = LOWER($1))
       AND (((e.created_at AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Manila')::date
         ${dateComparison} (NOW() AT TIME ZONE 'Asia/Manila')::date)
     ORDER BY e.created_at DESC, e.id DESC
     LIMIT $2 OFFSET $3`,
    [scope.barangayName, FLOOD_REPORT_PAGE_SIZE, offset],
  );
  const total = Number(rows[0]?.total_count || 0);
  return res.json({
    items: rows.map(({ total_count: _totalCount, ...item }) => item),
    page,
    pageSize: FLOOD_REPORT_PAGE_SIZE,
    total,
    totalPages: Math.max(1, Math.ceil(total / FLOOD_REPORT_PAGE_SIZE)),
    view,
  });
}

function averageSensorReading(sensors, field) {
  const values = sensors
    .filter((sensor) => sensor.active && sensor.readable)
    .map((sensor) => sensor[field])
    .filter((value) => value !== null && value !== undefined && value !== '')
    .map(Number)
    .filter(Number.isFinite);
  return values.length
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : null;
}

async function listWaterLevelSensors(req, res) {
  const scope = responseScope(req);
  const snapshot = await loadHardwareSensorSnapshot();
  const sensors = Array.isArray(snapshot?.sensors) ? snapshot.sensors : [];
  const normalizedBarangay = String(scope.barangayName || '')
    .trim()
    .toLowerCase()
    .replace(/^(barangay|brgy\.?)\s*/i, '');
  const scopedSensors = scope.barangayName
    ? sensors.filter((sensor) => String(sensor.barangayName || '')
      .trim()
      .toLowerCase()
      .replace(/^(barangay|brgy\.?)\s*/i, '') === normalizedBarangay)
    : sensors;

  return res.json({
    source: snapshot?.source || 'firebase-hardware',
    updatedAt: snapshot?.updatedAt || new Date().toISOString(),
    sensors: scopedSensors,
    averageTemperatureCelsius: averageSensorReading(scopedSensors, 'temperatureCelsius'),
    averageHumidityPercentage: averageSensorReading(scopedSensors, 'humidityPercentage'),
  });
}

async function heartbeatPresence(req, res) {
  responseScope(req);
  const { rows } = await pool.query(
    `UPDATE users
     SET is_active = TRUE, last_seen_at = NOW()
     WHERE id = $1 AND role IN ('rescuer', 'barangay_rescuer')
       AND COALESCE(is_archived, FALSE) = FALSE
     RETURNING last_seen_at`,
    [req.user.userId],
  );
  if (!rows[0]) throw httpError(404, 'Responder account not found.');
  return res.json({ online: true, lastSeenAt: rows[0].last_seen_at });
}

async function planEvacuationRoutingForLocation(scope, userId, observation) {
  const { rows } = await pool.query(
    `SELECT br.picked_up_at, br.responder_acknowledged_at,
            br.pickup_proximity_started_at, br.pickup_proximity_sample_count,
            br.pickup_last_observed_at,
            ir.id AS report_id, ir.status, ir.assigned_barangay, ir.evacuees_reserved,
            ir.evacuation_area_id, ir.latitude AS incident_latitude,
            ir.longitude AS incident_longitude
     FROM backup_requests br
     JOIN incident_reports ir ON ir.id = br.report_id
     WHERE br.assigned_rescuer_id = $1 AND br.dispatch_type = $2
       AND ($3::text IS NULL OR LOWER(ir.assigned_barangay) = LOWER($3))
       AND br.arrived_at IS NULL AND br.declined_at IS NULL
       AND ir.status IN ('pending', 'accepted', 'in_progress')
     ORDER BY br.assigned_at, br.id
     LIMIT 1`,
    [userId, scope.dispatchType, scope.barangayName],
  );
  const assignment = rows[0];
  if (!assignment?.responder_acknowledged_at) return [];

  const requiredSlots = Math.max(1, Number(assignment.evacuees_reserved || 1));
  let shouldRoute = Boolean(assignment.picked_up_at);
  let origin = { latitude: observation.latitude, longitude: observation.longitude };
  if (!assignment.picked_up_at && assignment.status === 'accepted') {
    const incidentDistance = assignment.incident_latitude != null && assignment.incident_longitude != null
      ? distanceMeters(
          observation.latitude,
          observation.longitude,
          Number(assignment.incident_latitude),
          Number(assignment.incident_longitude),
        )
      : Number.POSITIVE_INFINITY;
    const inference = evaluatePickupObservation({
      capturedAt: observation.capturedAt,
      accuracyMeters: observation.accuracyMeters,
      distanceMeters: incidentDistance,
      acknowledgedAt: assignment.responder_acknowledged_at,
      previousObservedAt: assignment.pickup_last_observed_at,
      proximityStartedAt: assignment.pickup_proximity_started_at,
      proximitySampleCount: assignment.pickup_proximity_sample_count,
    });
    shouldRoute = inference.qualified;
    origin = {
      latitude: Number(assignment.incident_latitude),
      longitude: Number(assignment.incident_longitude),
    };
  }
  if (!shouldRoute) return [];

  if (assignment.picked_up_at && assignment.evacuation_area_id) {
    const snapshotArea = await evacuationAreaStillHasCapacity(pool, assignment.evacuation_area_id, {
      requiredSlots,
      excludeReportId: assignment.report_id,
      barangayName: assignment.assigned_barangay,
      allowOtherBarangays: true,
      capacityLockHeld: true,
    });
    if (snapshotArea) return [];
  }

  return findAvailableEvacuationAreaCandidates(pool, origin.latitude, origin.longitude, {
    preferredAreaId: assignment.picked_up_at ? null : assignment.evacuation_area_id,
    requiredSlots,
    excludeReportId: assignment.report_id,
    barangayName: assignment.assigned_barangay,
    allowOtherBarangays: true,
  });
}

async function updateMyLocation(req, res) {
  const scope = responseScope(req);
  const latitude = Number(req.body?.latitude);
  const longitude = Number(req.body?.longitude);
  const accuracyMeters = Number(req.body?.accuracyMeters);
  const capturedAt = req.body?.capturedAt;
  const hasCapturedAt = Object.prototype.hasOwnProperty.call(req.body || {}, 'capturedAt');
  const capturedAtMs = Number.isFinite(Number(capturedAt))
    ? Number(capturedAt)
    : Date.parse(String(capturedAt || ''));
  // Legacy deployed clients did not send capture time. Preserve their receipt-
  // time behavior, but never turn an explicitly stale/future/invalid timestamp
  // into a fresh dispatch coordinate.
  const locationObservedAt = hasCapturedAt
    ? (Number.isFinite(capturedAtMs) ? new Date(capturedAtMs) : new Date(0))
    : null;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)
    || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    throw httpError(400, 'Valid latitude and longitude are required.');
  }
  // Any OSRM table request is performed from this unlocked preflight. The
  // transaction below repeats assignment checks and revalidates capacity.
  const plannedEvacuationAreas = await planEvacuationRoutingForLocation(
    scope,
    req.user.userId,
    { latitude, longitude, accuracyMeters, capturedAt },
  );
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const locationResult = await client.query(
      `UPDATE users SET current_latitude = $1, current_longitude = $2,
         location_updated_at = COALESCE($4::timestamptz, NOW()), last_seen_at = NOW(), is_active = TRUE
       WHERE id = $3 AND role IN ('rescuer', 'barangay_rescuer') AND COALESCE(is_archived, FALSE) = FALSE
       RETURNING location_updated_at`,
      [latitude, longitude, req.user.userId, locationObservedAt],
    );
    if (!locationResult.rows[0]) throw httpError(404, 'Responder account not found.');

    const assignmentResult = await client.query(
      `SELECT br.id AS backup_request_id, br.report_id, br.responder_acknowledged_at, br.picked_up_at,
              br.pickup_proximity_started_at, br.pickup_proximity_sample_count,
              br.pickup_last_observed_at,
              ir.status, ir.reported_by, ir.report_code, ir.assigned_barangay, ir.evacuees_reserved,
              ir.evacuation_area_id, ir.evacuation_area_name,
              ir.latitude AS incident_latitude,
              ir.longitude AS incident_longitude,
              ea.latitude AS evacuation_latitude, ea.longitude AS evacuation_longitude
       FROM backup_requests br
       JOIN incident_reports ir ON ir.id = br.report_id
       LEFT JOIN evacuation_areas ea ON ea.id = ir.evacuation_area_id
       WHERE br.assigned_rescuer_id = $1
         AND br.dispatch_type = $2
         AND ($3::text IS NULL OR LOWER(ir.assigned_barangay) = LOWER($3))
         AND br.arrived_at IS NULL AND br.declined_at IS NULL
         AND ir.status IN ('pending', 'accepted', 'in_progress')
       ORDER BY br.assigned_at, br.id
       LIMIT 1
       FOR UPDATE OF br, ir`,
      [req.user.userId, scope.dispatchType, scope.barangayName],
    );
    const assignment = assignmentResult.rows[0];
    if (!assignment || !assignment.responder_acknowledged_at) {
      await client.query('COMMIT');
      return res.json({ ...locationResult.rows[0], pickupConfirmed: false });
    }

    const incidentCoordinatesAvailable = assignment.incident_latitude != null && assignment.incident_longitude != null;
    const incidentDistanceMeters = incidentCoordinatesAvailable
      ? distanceMeters(latitude, longitude, Number(assignment.incident_latitude), Number(assignment.incident_longitude))
      : Number.POSITIVE_INFINITY;
    const wasPickedUp = Boolean(assignment.picked_up_at);
    let pickupConfirmed = false;
    let rerouted = false;
    let pickupInference = null;

    if (!assignment.picked_up_at && assignment.status === 'accepted') {
      pickupInference = evaluatePickupObservation({
        capturedAt,
        accuracyMeters,
        distanceMeters: incidentDistanceMeters,
        acknowledgedAt: assignment.responder_acknowledged_at,
        previousObservedAt: assignment.pickup_last_observed_at,
        proximityStartedAt: assignment.pickup_proximity_started_at,
        proximitySampleCount: assignment.pickup_proximity_sample_count,
      });
      if (pickupInference.accepted) {
        await client.query(
          `UPDATE backup_requests
           SET pickup_proximity_started_at = $1,
               pickup_proximity_sample_count = $2,
               pickup_last_observed_at = $3,
               pickup_last_latitude = $4,
               pickup_last_longitude = $5,
               pickup_last_accuracy_m = $6
           WHERE id = $7`,
          [
            pickupInference.proximityStartedAt,
            pickupInference.proximitySampleCount,
            pickupInference.observedAt,
            latitude,
            longitude,
            accuracyMeters,
            assignment.backup_request_id,
          ],
        );
      }
    }

    if (!assignment.picked_up_at && assignment.status === 'accepted' && pickupInference?.qualified) {
      const requiredSlots = Math.max(1, Number(assignment.evacuees_reserved || 1));
      const destinationArea = await revalidateEvacuationAreaCandidates(
        client,
        plannedEvacuationAreas,
        {
          requiredSlots,
          excludeReportId: assignment.report_id,
          barangayName: assignment.assigned_barangay,
          allowOtherBarangays: true,
        },
      );
      if (!destinationArea) {
        await client.query(
          `UPDATE backup_requests
           SET pickup_proximity_started_at = NULL,
               pickup_proximity_sample_count = 0
           WHERE id = $1`,
          [assignment.backup_request_id],
        );
        await client.query(
          `INSERT INTO report_status_logs
             (report_id, old_status, new_status, changed_by, action_note, metadata)
           SELECT $1, 'accepted', 'accepted', $2, $3, $4::jsonb
           WHERE NOT EXISTS (
             SELECT 1 FROM report_status_logs
             WHERE report_id = $1
               AND metadata->>'eventCode' = 'NO_VERIFIED_EVACUATION_DESTINATION'
               AND created_at >= NOW() - INTERVAL '10 minutes'
           )`,
          [
            assignment.report_id,
            req.user.userId,
            'Automatic pickup inference remained pending because no verified evacuation destination was available.',
            JSON.stringify({
              eventCode: 'NO_VERIFIED_EVACUATION_DESTINATION',
              backupRequestId: assignment.backup_request_id,
              automaticPickupDeferred: true,
              reason: 'No active destination in the six supported barangays with valid coordinates and available capacity could be verified.',
            }),
          ],
        );
        await client.query('COMMIT');
        return res.json({
          ...locationResult.rows[0],
          backupRequestId: assignment.backup_request_id,
          pickupConfirmed: false,
          operationalException: {
            code: 'NO_VERIFIED_EVACUATION_DESTINATION',
            message: 'Pickup was not inferred because no active evacuation center in the six supported barangays has verified coordinates, available capacity, and a reachable road route. Suitability and hazard clearance require operational review.',
          },
          pickupInference: {
            accepted: true,
            qualified: true,
            reason: pickupInference.reason,
            sampleCount: pickupInference.proximitySampleCount,
            requiredSamples: REQUIRED_SAMPLES,
          },
        });
      }
      assignment.evacuation_area_id = Number(destinationArea.id);
      assignment.evacuation_area_name = destinationArea.name;
      assignment.evacuation_latitude = Number(destinationArea.latitude);
      assignment.evacuation_longitude = Number(destinationArea.longitude);
      const transitionResult = await client.query(
        `UPDATE incident_reports
         SET evacuation_area_id = $1, evacuation_area_name = $2,
             status = 'in_progress', updated_at = NOW(), updated_by = $3
         WHERE id = $4 AND status = 'accepted'
         RETURNING id`,
        [destinationArea.id, destinationArea.name, req.user.userId, assignment.report_id],
      );
      if (!transitionResult.rows[0]) {
        await client.query('COMMIT');
        return res.json({
          ...locationResult.rows[0],
          pickupConfirmed: false,
          pickupInference: { reason: 'status-already-transitioned' },
        });
      }
      const pickupResult = await client.query(
        `UPDATE backup_requests SET picked_up_at = COALESCE(picked_up_at, NOW())
         WHERE id = $1 RETURNING picked_up_at`,
        [assignment.backup_request_id],
      );
      assignment.picked_up_at = pickupResult.rows[0].picked_up_at;
      await client.query(
        `INSERT INTO report_status_logs (report_id, old_status, new_status, changed_by, action_note, metadata)
         VALUES ($1, $2, 'in_progress', $3, $4, $5::jsonb)`,
        [assignment.report_id, 'accepted', req.user.userId, `Sustained responder proximity inferred pickup. Routing to ${assignment.evacuation_area_name}.`, JSON.stringify({ backupRequestId: assignment.backup_request_id, evacuationAreaId: assignment.evacuation_area_id, pickedUp: true, automatic: true, inference: 'fresh accurate incident-associated GPS samples showed sustained proximity; GPS alone does not prove physical pickup', sampleCount: pickupInference.proximitySampleCount, sustainedMs: pickupInference.sustainedMs })],
      );
      await client.query(
        `INSERT INTO user_notifications (user_id, report_id, title, body)
         VALUES ($1, $2, $3, $4)`,
        [assignment.reported_by, assignment.report_id, `Report ${assignment.report_code || assignment.report_id} updated`, `Pickup was inferred from sustained responder proximity. The route now leads to ${assignment.evacuation_area_name}.`],
      );
      pickupConfirmed = true;
    }

    if (wasPickedUp && assignment.evacuation_area_id) {
      const requiredSlots = Math.max(1, Number(assignment.evacuees_reserved || 1));
      const currentArea = await evacuationAreaStillHasCapacity(
        client,
        assignment.evacuation_area_id,
        {
          requiredSlots,
          excludeReportId: assignment.report_id,
          barangayName: assignment.assigned_barangay,
          allowOtherBarangays: true,
        },
      );
      if (!currentArea) {
        const replacementArea = await revalidateEvacuationAreaCandidates(
          client,
          plannedEvacuationAreas,
          {
            requiredSlots,
            excludeReportId: assignment.report_id,
            barangayName: assignment.assigned_barangay,
            allowOtherBarangays: true,
          },
        );
        if (!replacementArea) {
          throw httpError(409, 'The assigned evacuation center is full and no reachable alternative currently has enough capacity.');
        }

        const previousAreaName = assignment.evacuation_area_name;
        assignment.evacuation_area_id = Number(replacementArea.id);
        assignment.evacuation_area_name = replacementArea.name;
        assignment.evacuation_latitude = Number(replacementArea.latitude);
        assignment.evacuation_longitude = Number(replacementArea.longitude);
        await client.query(
          `UPDATE incident_reports
           SET evacuation_area_id = $1, evacuation_area_name = $2,
               updated_at = NOW(), updated_by = $3
           WHERE id = $4`,
          [replacementArea.id, replacementArea.name, req.user.userId, assignment.report_id],
        );
        await client.query(
          `INSERT INTO report_status_logs (report_id, old_status, new_status, changed_by, action_note, metadata)
           VALUES ($1, $2, $2, $3, $4, $5::jsonb)`,
          [assignment.report_id, assignment.status, req.user.userId, `Evacuation center capacity changed. Route redirected from ${previousAreaName || 'the previous center'} to ${replacementArea.name}.`, JSON.stringify({ backupRequestId: assignment.backup_request_id, previousEvacuationAreaName: previousAreaName, evacuationAreaId: replacementArea.id, rerouted: true, automatic: true })],
        );
        await client.query(
          `INSERT INTO user_notifications (user_id, report_id, title, body)
           VALUES ($1, $2, $3, $4)`,
          [assignment.reported_by, assignment.report_id, `Evacuation route updated`, `Your assigned evacuation center reached capacity. Your responder is now taking you to ${replacementArea.name}.`],
        );
        rerouted = true;
      }
    }

    const destinationLatitude = Number(assignment.picked_up_at
      ? assignment.evacuation_latitude
      : assignment.incident_latitude);
    const destinationLongitude = Number(assignment.picked_up_at
      ? assignment.evacuation_longitude
      : assignment.incident_longitude);
    const currentDistanceMeters = Number.isFinite(destinationLatitude) && Number.isFinite(destinationLongitude)
      ? distanceMeters(latitude, longitude, destinationLatitude, destinationLongitude)
      : null;

    await client.query('COMMIT');
    return res.json({
      ...locationResult.rows[0],
      backupRequestId: assignment.backup_request_id,
      distanceMeters: currentDistanceMeters == null ? null : Math.round(currentDistanceMeters),
      pickupConfirmed,
      pickupInference: pickupInference ? {
        accepted: pickupInference.accepted,
        qualified: pickupInference.qualified,
        reason: pickupInference.reason,
        sampleCount: pickupInference.proximitySampleCount || 0,
        requiredSamples: REQUIRED_SAMPLES,
      } : null,
      rerouted,
      evacuationAreaId: assignment.evacuation_area_id,
      evacuationAreaName: assignment.evacuation_area_name,
    });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  listLiveLocations,
  listAccounts,
  listArchivedAccounts,
  createAccount,
  updateAccount,
  archiveAccount,
  restoreAccount,
  permanentlyDeleteAccount,
  listMyIncidents,
  listMyIncidentHistory,
  listMyCompleteIncidentHistory,
  listFloodReports,
  listFloodReportLogs,
  listWaterLevelSensors,
  heartbeatPresence,
  updateMyLocation,
};
