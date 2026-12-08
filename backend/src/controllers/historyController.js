const pool = require('../config/db');
const { SUPPORTED_BARANGAYS } = require('../services/supportedBarangays');

const PAGE_SIZE = 20;
const SUPPORTED_KEYS = SUPPORTED_BARANGAYS.map((name) => name.toLowerCase());

function parseFilters(req) {
  const page = Math.max(1, Number.parseInt(String(req.query?.page || '1'), 10) || 1);
  const month = req.query?.month ? Number(req.query.month) : null;
  const year = req.query?.year ? Number(req.query.year) : null;
  const search = String(req.query?.search || '').trim().toLowerCase().slice(0, 120);
  if (month !== null && (!Number.isInteger(month) || month < 1 || month > 12)) {
    const error = new Error('Month must be between 1 and 12.');
    error.status = 400;
    throw error;
  }
  if (year !== null && (!Number.isInteger(year) || year < 2000 || year > 2100)) {
    const error = new Error('Enter a valid year.');
    error.status = 400;
    throw error;
  }
  let periodStart = null;
  let periodEnd = null;
  if (year !== null) {
    const firstMonth = month === null ? 0 : month - 1;
    const monthCount = month === null ? 12 : 1;
    periodStart = new Date(Date.UTC(year, firstMonth, 1) - 8 * 60 * 60 * 1000);
    periodEnd = new Date(Date.UTC(year, firstMonth + monthCount, 1) - 8 * 60 * 60 * 1000);
  }
  return { page, month, year, search, periodStart, periodEnd, monthOnly: year === null ? month : null, offset: (page - 1) * PAGE_SIZE };
}

function historyScope(req) {
  if (!['admin', 'barangay'].includes(req.user?.role)) {
    const error = new Error('Admin or barangay access required.');
    error.status = 403;
    throw error;
  }
  const barangayName = req.user.role === 'barangay' ? String(req.user.barangayName || '').trim() : null;
  if (req.user.role === 'barangay' && !barangayName) {
    const error = new Error('No barangay is assigned to this account.');
    error.status = 403;
    throw error;
  }
  return barangayName;
}

function paginatedResponse(rows, filters) {
  const total = Number(rows[0]?.total_count || 0);
  return {
    items: rows.map(({ total_count: _totalCount, ...item }) => item),
    page: filters.page,
    pageSize: PAGE_SIZE,
    total,
    totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
  };
}

async function listIncidentHistory(req, res) {
  const barangayName = historyScope(req);
  const filters = parseFilters(req);
  const { rows } = await pool.query(
    `SELECT r.id, r.report_code, r.status, r.location,
            r.assigned_barangay, r.evacuation_area_name, r.created_at, r.resolved_at,
            NULLIF(TRIM(CONCAT_WS(' ', reporter.first_name, reporter.last_name)), '') AS reporter_name,
            CONCAT('USR-', EXTRACT(YEAR FROM reporter.created_at)::text, '-', LPAD(reporter.id::text, 5, '0')) AS reporter_account_id,
            COUNT(*) OVER() AS total_count
     FROM incident_reports r
     LEFT JOIN users reporter ON reporter.id = r.reported_by
     WHERE r.assigned_barangay_id IN (
       SELECT id FROM barangays WHERE LOWER(name) = ANY($1::text[])
     )
       AND r.status = 'resolved'
       AND ($2::text IS NULL OR r.assigned_barangay_id = (
         SELECT id FROM barangays WHERE LOWER(name) = LOWER($2) LIMIT 1
       ))
       AND ($3::timestamptz IS NULL OR r.created_at >= $3)
       AND ($4::timestamptz IS NULL OR r.created_at < $4)
       AND ($5::integer IS NULL OR EXTRACT(MONTH FROM r.created_at AT TIME ZONE 'Asia/Manila') = $5)
       AND ($6::text = ''
         OR LOWER(COALESCE(r.report_code, '')) LIKE '%' || $6 || '%'
         OR LOWER(COALESCE(CONCAT_WS(' ', reporter.first_name, reporter.last_name), '')) LIKE '%' || $6 || '%'
         OR LOWER(COALESCE(r.location, '')) LIKE '%' || $6 || '%'
         OR LOWER(COALESCE(r.assigned_barangay, '')) LIKE '%' || $6 || '%'
         OR LOWER(COALESCE(CONCAT('USR-', EXTRACT(YEAR FROM reporter.created_at)::text, '-', LPAD(reporter.id::text, 5, '0')), '')) LIKE '%' || $6 || '%')
     ORDER BY r.created_at DESC, r.id DESC
     LIMIT $7 OFFSET $8`,
    [SUPPORTED_KEYS, barangayName, filters.periodStart, filters.periodEnd, filters.monthOnly, filters.search, PAGE_SIZE, filters.offset],
  );
  return res.json(paginatedResponse(rows, filters));
}

async function listBackupHistory(req, res) {
  const barangayName = historyScope(req);
  const filters = parseFilters(req);
  const { rows } = await pool.query(
    `SELECT br.id, br.barangay_name, br.created_at, br.arrived_at,
            ir.report_code,
            NULLIF(TRIM(CONCAT_WS(' ', requester.first_name, requester.last_name)), '') AS requested_by_name,
            NULLIF(TRIM(CONCAT_WS(' ', rescuer.first_name, rescuer.last_name)), '') AS rescuer_name,
            CONCAT('RSC-', EXTRACT(YEAR FROM rescuer.created_at)::text, '-', LPAD(rescuer.id::text, 5, '0')) AS rescuer_account_id,
            COUNT(*) OVER() AS total_count
     FROM backup_requests br
     LEFT JOIN incident_reports ir ON ir.id = br.report_id
     LEFT JOIN users requester ON requester.id = br.requested_by
     LEFT JOIN users rescuer ON rescuer.id = br.assigned_rescuer_id
     WHERE br.dispatch_type = 'cddrmd_backup'
       AND br.arrived_at IS NOT NULL
       AND br.barangay_id IN (
         SELECT id FROM barangays WHERE LOWER(name) = ANY($1::text[])
       )
       AND ($2::text IS NULL OR br.barangay_id = (
         SELECT id FROM barangays WHERE LOWER(name) = LOWER($2) LIMIT 1
       ))
       AND ($3::timestamptz IS NULL OR br.created_at >= $3)
       AND ($4::timestamptz IS NULL OR br.created_at < $4)
       AND ($5::integer IS NULL OR EXTRACT(MONTH FROM br.created_at AT TIME ZONE 'Asia/Manila') = $5)
       AND ($6::text = ''
         OR LOWER(COALESCE(ir.report_code, '')) LIKE '%' || $6 || '%'
         OR LOWER(COALESCE(br.barangay_name, '')) LIKE '%' || $6 || '%'
         OR LOWER(COALESCE(CONCAT_WS(' ', requester.first_name, requester.last_name), '')) LIKE '%' || $6 || '%'
         OR LOWER(COALESCE(CONCAT_WS(' ', rescuer.first_name, rescuer.last_name), '')) LIKE '%' || $6 || '%'
         OR LOWER(COALESCE(CONCAT('BKP-', EXTRACT(YEAR FROM br.created_at)::text, '-', LPAD(br.id::text, 5, '0')), '')) LIKE '%' || $6 || '%')
     ORDER BY br.created_at DESC, br.id DESC
     LIMIT $7 OFFSET $8`,
    [SUPPORTED_KEYS, barangayName, filters.periodStart, filters.periodEnd, filters.monthOnly, filters.search, PAGE_SIZE, filters.offset],
  );
  return res.json(paginatedResponse(rows, filters));
}

async function listWaterLevelHistory(req, res) {
  const barangayName = historyScope(req);
  const filters = parseFilters(req);
  const { rows } = await pool.query(
    `SELECT e.id, e.event_key, e.barangay_name, e.hardware_no, e.level,
            e.water_level_percentage,
            COALESCE(
              e.distance_cm,
              GREATEST(2, LEAST(20, 20 - (e.water_level_percentage * 0.18)))
            ) AS distance_cm,
            e.created_at,
            COUNT(*) OVER() AS total_count
     FROM flood_sensor_alert_events e
     WHERE e.barangay_id IN (
       SELECT id FROM barangays WHERE LOWER(name) = ANY($1::text[])
     )
       AND ($2::text IS NULL OR e.barangay_id = (
         SELECT id FROM barangays WHERE LOWER(name) = LOWER($2) LIMIT 1
       ))
       AND ($3::timestamptz IS NULL OR e.created_at >= $3)
       AND ($4::timestamptz IS NULL OR e.created_at < $4)
       AND ($5::integer IS NULL OR EXTRACT(MONTH FROM e.created_at AT TIME ZONE 'Asia/Manila') = $5)
       AND ($6::text = ''
         OR LOWER(COALESCE(e.event_key, '')) LIKE '%' || $6 || '%'
         OR LOWER(COALESCE(e.hardware_no, '')) LIKE '%' || $6 || '%'
         OR LOWER(COALESCE(e.barangay_name, '')) LIKE '%' || $6 || '%'
         OR LOWER(COALESCE(e.level, '')) LIKE '%' || $6 || '%')
     ORDER BY e.created_at DESC, e.id DESC
     LIMIT $7 OFFSET $8`,
    [SUPPORTED_KEYS, barangayName, filters.periodStart, filters.periodEnd, filters.monthOnly, filters.search, PAGE_SIZE, filters.offset],
  );
  return res.json(paginatedResponse(rows, filters));
}

module.exports = { listIncidentHistory, listBackupHistory, listWaterLevelHistory };
