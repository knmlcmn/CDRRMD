const assert = require('node:assert/strict');
const test = require('node:test');
const { Pool } = require('pg');
const authService = require('../src/services/authService');
const authPool = require('../src/config/db');
const { hashRefreshToken, issueTokens, verifyRefreshToken } = require('../src/utils/authTokens');

const connectionString = process.env.PHASE1_TEST_DATABASE_URL;
const integrationTest = connectionString ? test : test.skip;

function incidentValues(userId, key, overrides = {}) {
  return [
    '',
    'rescue',
    overrides.location || `Phase 1 test ${key}`,
    14.20,
    121.16,
    'Palingon',
    'Request Rescue',
    1,
    userId,
    overrides.status || 'pending',
    overrides.evacuationAreaId || null,
    overrides.reserved || 1,
    key,
  ];
}

async function insertIncident(client, userId, key, overrides = {}) {
  return client.query(
    `INSERT INTO incident_reports
       (report_code, report_type, location, latitude, longitude,
        assigned_barangay, incident_type, estimated_people, reported_by,
        status, evacuation_area_id, evacuees_reserved, submission_idempotency_key,
        submission_payload_hash)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $13)
     ON CONFLICT (reported_by, submission_idempotency_key)
       WHERE report_type = 'rescue'
         AND submission_idempotency_key IS NOT NULL
         AND status IN ('pending', 'accepted', 'in_progress')
       DO NOTHING
     RETURNING id`,
    incidentValues(userId, key, overrides),
  );
}

integrationTest('Phase 1 database invariants hold under concurrent transactions', async (t) => {
  assert.match(connectionString, /(?:localhost|127\.0\.0\.1):55432\//, 'test must use the isolated local cluster');
  const pool = new Pool({ connectionString, ssl: false, max: 12 });
  let userId;

  await t.test('setup isolated fixtures', async () => {
    await pool.query('TRUNCATE user_notifications, user_refresh_tokens, incident_reports, evacuation_areas, users RESTART IDENTITY CASCADE');
    const user = await pool.query(
      `INSERT INTO users (username, email, password_hash, role, first_name, last_name)
       VALUES ('phase1resident', 'phase1@example.test', 'not-used', 'user', 'Phase', 'One')
       RETURNING id`,
    );
    userId = user.rows[0].id;
  });

  await t.test('database uniqueness admits one concurrent rescue submission', async () => {
    const key = 'request:concurrent-duplicate';
    const [first, second] = await Promise.all([
      insertIncident(pool, userId, key),
      insertIncident(pool, userId, key),
    ]);
    assert.equal(first.rowCount + second.rowCount, 1);
    const stored = await pool.query(
      'SELECT COUNT(*)::int AS count FROM incident_reports WHERE submission_idempotency_key = $1',
      [key],
    );
    assert.equal(stored.rows[0].count, 1);
  });

  await t.test('compare-and-set allows only one simultaneous status transition', async () => {
    const created = await insertIncident(pool, userId, 'request:status-race', { location: 'Status race' });
    const reportId = created.rows[0].id;
    const transition = (nextStatus) => pool.query(
      `UPDATE incident_reports SET status = $1, updated_at = NOW()
       WHERE id = $2 AND status = 'pending' RETURNING status`,
      [nextStatus, reportId],
    );
    const [accepted, declined] = await Promise.all([
      transition('accepted'),
      transition('declined'),
    ]);
    assert.equal(accepted.rowCount + declined.rowCount, 1);
    const final = await pool.query('SELECT status FROM incident_reports WHERE id = $1', [reportId]);
    assert.ok(['accepted', 'declined'].includes(final.rows[0].status));
  });

  await t.test('one-time refresh token consumption rejects concurrent reuse', async () => {
    const tokenHash = 'a'.repeat(64);
    await pool.query(
      `INSERT INTO user_refresh_tokens (user_id, token_hash, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '1 hour')`,
      [userId, tokenHash],
    );
    const consume = async () => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await client.query(
          `UPDATE user_refresh_tokens SET revoked_at = NOW()
           WHERE id = (
             SELECT id FROM user_refresh_tokens
             WHERE user_id = $1 AND token_hash = $2
               AND revoked_at IS NULL AND expires_at > NOW()
             ORDER BY id DESC LIMIT 1 FOR UPDATE
           ) AND revoked_at IS NULL
           RETURNING id`,
          [userId, tokenHash],
        );
        await client.query('COMMIT');
        return result.rowCount;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    };
    const results = await Promise.all([consume(), consume()]);
    assert.equal(results.reduce((sum, count) => sum + count, 0), 1);
  });

  await t.test('refresh service rotates once and preserves the winning session', async () => {
    const user = (await pool.query('SELECT * FROM users WHERE id = $1', [userId])).rows[0];
    const original = issueTokens(user).refreshToken;
    await pool.query(
      `INSERT INTO user_refresh_tokens (user_id, token_hash, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '1 hour')`,
      [userId, hashRefreshToken(original)],
    );
    const attempts = await Promise.allSettled([
      authService.refresh({ refreshToken: original }),
      authService.refresh({ refreshToken: original }),
    ]);
    const successes = attempts.filter((attempt) => attempt.status === 'fulfilled');
    const failures = attempts.filter((attempt) => attempt.status === 'rejected');
    assert.equal(successes.length, 1);
    assert.equal(failures.length, 1);
    assert.equal(failures[0].reason.code, 'AUTH_REFRESH_INVALID');
    assert.notEqual(successes[0].value.refreshToken, original);
    assert.equal(verifyRefreshToken(successes[0].value.refreshToken).userId, userId);
    const active = await pool.query(
      'SELECT COUNT(*)::int AS count FROM user_refresh_tokens WHERE user_id = $1 AND revoked_at IS NULL',
      [userId],
    );
    assert.equal(active.rows[0].count, 1);
  });

  await t.test('capacity lock serializes competing reservations without overbooking', async () => {
    const area = await pool.query(
      `INSERT INTO evacuation_areas
         (name, barangay, latitude, longitude, capacity, evacuees, is_active)
       VALUES ('Phase 1 Center', 'Palingon', 14.21, 121.17, 3, 1, TRUE)
       RETURNING id`,
    );
    const areaId = area.rows[0].id;
    const reserve = async (key) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock($1)', [880021]);
        const capacity = await client.query(
          `SELECT ea.capacity, ea.evacuees,
                  COALESCE(SUM(ir.evacuees_reserved), 0)::int AS incoming
           FROM evacuation_areas ea
           LEFT JOIN incident_reports ir ON ir.evacuation_area_id = ea.id
             AND ir.status IN ('accepted', 'in_progress')
             AND ir.evacuation_arrived_at IS NULL
           WHERE ea.id = $1
           GROUP BY ea.id`,
          [areaId],
        );
        const row = capacity.rows[0];
        let inserted = 0;
        if (Number(row.evacuees) + Number(row.incoming) + 2 <= Number(row.capacity)) {
          inserted = (await insertIncident(client, userId, key, {
            location: key,
            status: 'accepted',
            evacuationAreaId: areaId,
            reserved: 2,
          })).rowCount;
        }
        await client.query('COMMIT');
        return inserted;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    };
    const reservations = await Promise.all([
      reserve('request:capacity-a'),
      reserve('request:capacity-b'),
    ]);
    assert.equal(reservations[0] + reservations[1], 1);
    const total = await pool.query(
      `SELECT ea.evacuees + COALESCE(SUM(ir.evacuees_reserved), 0)::int AS occupied
       FROM evacuation_areas ea
       LEFT JOIN incident_reports ir ON ir.evacuation_area_id = ea.id
         AND ir.status IN ('accepted', 'in_progress')
         AND ir.evacuation_arrived_at IS NULL
       WHERE ea.id = $1 GROUP BY ea.id`,
      [areaId],
    );
    assert.equal(Number(total.rows[0].occupied), 3);
  });

  await t.test('durable notification key admits one logical notification', async () => {
    const key = 'report:phase1:accepted';
    const insert = () => pool.query(
      `INSERT INTO user_notifications (user_id, title, body, idempotency_key)
       VALUES ($1, 'Phase 1', 'Accepted', $2)
       ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
       RETURNING id`,
      [userId, key],
    );
    const [first, second] = await Promise.all([insert(), insert()]);
    assert.equal(first.rowCount + second.rowCount, 1);
  });

  await t.test('durable push lease admits one concurrent logical processor', async () => {
    await pool.query(
      `INSERT INTO user_device_push_tokens (user_id, expo_push_token, platform)
       VALUES ($1, 'ExponentPushToken[phase1test]', 'android')`,
      [userId],
    );
    const notification = await pool.query(
      `INSERT INTO user_notifications
         (user_id, title, body, category, severity, source_event_key, idempotency_key)
       VALUES ($1, 'Flood', 'Flood warning', 'flood_sensor', 'high',
               'phase1-event', 'flood:phase1-event')
       RETURNING id`,
      [userId],
    );
    const notificationId = notification.rows[0].id;
    const claim = async (claimToken) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await client.query(
          `WITH candidate AS (
             SELECT id FROM user_notifications
             WHERE id = $1 AND push_sent_at IS NULL
               AND push_claimed_at IS NULL
             FOR UPDATE SKIP LOCKED
           )
           UPDATE user_notifications n
           SET push_claim_token = $2, push_claimed_at = NOW(), push_attempted_at = NOW()
           FROM candidate WHERE n.id = candidate.id
           RETURNING n.id`,
          [notificationId, claimToken],
        );
        await client.query('COMMIT');
        return result.rowCount;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    };
    const claims = await Promise.all([claim('claim-a'), claim('claim-b')]);
    assert.equal(claims[0] + claims[1], 1);
  });

  await pool.end();
  await authPool.end();
});
