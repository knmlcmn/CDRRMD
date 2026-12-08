const assert = require('node:assert/strict');
const test = require('node:test');
const jwt = require('jsonwebtoken');

const connectionString = process.env.PHASE2_API_TEST_DATABASE_URL;
const integrationTest = connectionString ? test : test.skip;

integrationTest('Phase 2 API payloads preserve legacy and paginated client contracts', async (t) => {
  assert.match(connectionString, /(?:localhost|127\.0\.0\.1):55432\//, 'test must use the isolated local cluster');
  const pool = require('../src/config/db');
  const app = require('../src/app');
  const secret = process.env.JWT_SECRET || 'cddrmd-dev-access-secret';
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await pool.end();
  });

  await pool.query('TRUNCATE user_notifications, user_refresh_tokens, backup_requests, incident_reports, evacuation_areas, users RESTART IDENTITY CASCADE');
  const users = (await pool.query(
    `INSERT INTO users (username, email, password_hash, role, first_name, last_name, barangay_name)
     VALUES ('phase2admin', 'admin@example.test', 'not-used', 'admin', 'Phase', 'Admin', NULL),
            ('phase2barangay', 'barangay@example.test', 'not-used', 'barangay', 'Phase', 'Barangay', 'Palingon'),
            ('phase2resident', 'resident@example.test', 'not-used', 'user', 'Phase', 'Resident', 'Palingon')
     RETURNING id, username, role, barangay_name`,
  )).rows;
  const byRole = Object.fromEntries(users.map((user) => [user.role, user]));
  const center = (await pool.query(
    `INSERT INTO evacuation_areas (name, barangay, latitude, longitude, capacity, evacuees, is_active)
     VALUES ('Compatibility Center', 'Palingon', 14.21, 121.17, 20, 1, TRUE) RETURNING id`,
  )).rows[0];
  const proof = 'data:image/jpeg;base64,UEhBU0Uy';
  const active = (await pool.query(
    `INSERT INTO incident_reports
       (report_code, report_type, location, latitude, longitude, assigned_barangay, incident_type,
        estimated_people, image_base64, reported_by, status, evacuation_area_id, evacuation_area_name,
        evacuees_reserved, submission_idempotency_key, submission_payload_hash)
     VALUES ('RPT-PHASE2-ACTIVE', 'rescue', 'Compatibility active', 14.22, 121.18, 'Palingon',
             'Request Rescue', 1, $1, $2, 'accepted', $3, 'Compatibility Center', 1,
             'phase2-active', 'phase2-active') RETURNING id`,
    [proof, byRole.user.id, center.id],
  )).rows[0];
  await pool.query(
    `INSERT INTO incident_reports
       (report_code, report_type, location, latitude, longitude, assigned_barangay, incident_type,
        estimated_people, reported_by, status, evacuation_area_id, evacuation_area_name,
        evacuees_reserved, evacuation_arrived_at, resolved_at)
     VALUES ('RPT-PHASE2-RESOLVED', 'rescue', 'Compatibility resolved', 14.22, 121.18, 'Palingon',
             'Request Rescue', 1, $1, 'resolved', $2, 'Compatibility Center', 1, NOW(), NOW())`,
    [byRole.user.id, center.id],
  );

  const baseUrl = `http://127.0.0.1:${server.address().port}/api`;
  const tokenFor = (user) => jwt.sign({
    userId: user.id,
    username: user.username,
    role: user.role,
    barangayName: user.barangay_name || null,
  }, secret, { expiresIn: '5m' });
  const request = async (path, user) => {
    const response = await fetch(`${baseUrl}${path}`, { headers: { Authorization: `Bearer ${tokenFor(user)}` } });
    return { status: response.status, body: await response.json() };
  };

  await t.test('recurring report payload is lightweight and proof remains on demand', async () => {
    const resident = await request('/reports/mine', byRole.user);
    assert.equal(resident.status, 200);
    const residentActive = resident.body.find((report) => report.id === active.id);
    assert.equal(residentActive.has_image, true);
    assert.equal(Object.hasOwn(residentActive, 'image_base64'), false);
    const admin = await request('/reports', byRole.admin);
    assert.equal(admin.status, 200);
    assert.equal(admin.body[0].has_image, true);
    assert.equal(Object.hasOwn(admin.body[0], 'image_base64'), false);
    const image = await request(`/reports/${active.id}/image`, byRole.admin);
    assert.equal(image.status, 200);
    assert.equal(image.body.image_base64, proof);
    const barangayImage = await request(`/barangay/reports/${active.id}/image`, byRole.barangay);
    assert.equal(barangayImage.status, 200);
    assert.equal(barangayImage.body.image_base64, proof);
  });

  await t.test('incident history keeps the legacy array and adds an opt-in page envelope', async () => {
    const legacy = await request('/reports/history', byRole.admin);
    assert.equal(legacy.status, 200);
    assert.ok(Array.isArray(legacy.body));
    const paged = await request('/reports/history?page=1&limit=50', byRole.admin);
    assert.equal(paged.status, 200);
    assert.ok(Array.isArray(paged.body.items));
    assert.equal(paged.body.page, 1);
    assert.equal(paged.body.total, 1);
  });

  await t.test('evacuation cases keep the legacy tabs and add an opt-in page envelope', async () => {
    const legacy = await request(`/barangay/evacuation-centers/${center.id}/cases`, byRole.barangay);
    assert.equal(legacy.status, 200);
    assert.ok(Array.isArray(legacy.body.incoming));
    assert.ok(Array.isArray(legacy.body.resolved));
    const paged = await request(`/barangay/evacuation-centers/${center.id}/cases?view=resolved&page=1&limit=25`, byRole.barangay);
    assert.equal(paged.status, 200);
    assert.ok(Array.isArray(paged.body.items));
    assert.equal(paged.body.view, 'resolved');
    assert.equal(paged.body.total, 1);
  });
});
