const assert = require('node:assert/strict');
const test = require('node:test');
const { Pool } = require('pg');
const {
  findAvailableEvacuationAreaCandidates,
  revalidateEvacuationAreaCandidates,
} = require('../src/services/evacuationRoutingService');

const connectionString = process.env.PHASE2_TEST_DATABASE_URL;
const integrationTest = connectionString ? test : test.skip;

function osrmResponse(distances) {
  return {
    ok: true,
    async json() {
      return {
        code: 'Ok',
        sources: [{ distance: 2 }],
        destinations: distances.map(() => ({ distance: 2 })),
        distances: [distances],
        durations: [distances.map((distance) => distance / 5)],
      };
    },
  };
}

integrationTest('Phase 2 routing plans outside the capacity lock and revalidates authoritatively', async (t) => {
  assert.match(connectionString, /(?:localhost|127\.0\.0\.1):55432\//, 'test must use the isolated local cluster');
  const pool = new Pool({ connectionString, ssl: false, max: 8 });
  const originalFetch = global.fetch;
  t.after(async () => {
    global.fetch = originalFetch;
    await pool.end();
  });

  await pool.query('TRUNCATE user_notifications, user_refresh_tokens, backup_requests, incident_reports, evacuation_areas, users RESTART IDENTITY CASCADE');
  const userId = (await pool.query(
    `INSERT INTO users (username, email, password_hash, role, first_name, last_name)
     VALUES ('phase2resident', 'phase2@example.test', 'not-used', 'user', 'Phase', 'Two') RETURNING id`,
  )).rows[0].id;
  const centers = (await pool.query(
    `INSERT INTO evacuation_areas (name, barangay, latitude, longitude, capacity, evacuees, is_active)
     VALUES ('Near Center', 'Palingon', 14.21, 121.17, 2, 0, TRUE),
            ('Fallback Center', 'Lingga', 14.20, 121.16, 2, 0, TRUE)
     RETURNING id, name, barangay, latitude, longitude`,
  )).rows;

  global.fetch = async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
    return osrmResponse([500, 1000]);
  };

  let candidates;
  await t.test('a held transaction capacity lock does not block OSRM planning', async () => {
    const lockClient = await pool.connect();
    try {
      await lockClient.query('BEGIN');
      await lockClient.query('SELECT pg_advisory_xact_lock($1)', [880021]);
      candidates = await Promise.race([
        findAvailableEvacuationAreaCandidates(pool, 14.22, 121.18, {
          requiredSlots: 2,
          barangayName: 'Palingon',
          allowOtherBarangays: true,
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('routing waited on the capacity transaction lock')), 500)),
      ]);
      assert.deepEqual(candidates.map(({ id }) => Number(id)), centers.map(({ id }) => Number(id)));
    } finally {
      await lockClient.query('ROLLBACK');
      lockClient.release();
    }
  });

  await t.test('capacity changes after OSRM planning select the next routed candidate', async () => {
    await pool.query('UPDATE evacuation_areas SET evacuees = capacity WHERE id = $1', [centers[0].id]);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const selected = await revalidateEvacuationAreaCandidates(client, candidates, {
        requiredSlots: 2,
        barangayName: 'Palingon',
        allowOtherBarangays: true,
      });
      assert.equal(Number(selected.id), Number(centers[1].id));
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });

  await t.test('competing post-route reservations cannot overbook the fallback center', async () => {
    const reserve = async (key) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const selected = await revalidateEvacuationAreaCandidates(client, candidates, {
          requiredSlots: 2,
          barangayName: 'Palingon',
          allowOtherBarangays: true,
        });
        if (!selected) {
          await client.query('ROLLBACK');
          return 0;
        }
        await client.query(
          `INSERT INTO incident_reports
             (report_code, report_type, location, latitude, longitude, assigned_barangay,
              incident_type, estimated_people, reported_by, status, evacuation_area_id,
              evacuation_area_name, evacuees_reserved, submission_idempotency_key, submission_payload_hash)
           VALUES ('', 'rescue', $1, 14.22, 121.18, 'Palingon', 'Request Rescue', 2,
                   $2, 'accepted', $3, $4, 2, $5, $5)`,
          [key, userId, selected.id, selected.name, key],
        );
        await client.query('COMMIT');
        return 1;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    };
    const results = await Promise.all([reserve('phase2-capacity-a'), reserve('phase2-capacity-b')]);
    assert.equal(results.reduce((sum, value) => sum + value, 0), 1);
    const occupied = await pool.query(
      `SELECT ea.evacuees + COALESCE(SUM(ir.evacuees_reserved), 0)::int AS total
       FROM evacuation_areas ea
       LEFT JOIN incident_reports ir ON ir.evacuation_area_id = ea.id
         AND ir.status IN ('accepted', 'in_progress') AND ir.evacuation_arrived_at IS NULL
       WHERE ea.id = $1 GROUP BY ea.id`,
      [centers[1].id],
    );
    assert.equal(Number(occupied.rows[0].total), 2);
  });
});
