const assert = require('node:assert/strict');
const { Pool } = require('pg');

async function readStdinLines() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

async function fingerprint(connectionString) {
  const url = new URL(connectionString);
  if (!url.hostname.endsWith('.neon.tech')) throw new Error('Expected a Neon connection.');
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10_000 });
  try {
    const { rows } = await pool.query(`
      SELECT
        (SELECT COALESCE(MAX(version), 0)::integer FROM schema_migrations) AS schema_version,
        (SELECT COUNT(*)::integer FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE') AS table_count,
        (SELECT COUNT(*)::integer FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = 'public') AS constraint_count,
        (SELECT COUNT(*)::integer FROM pg_indexes WHERE schemaname = 'public') AS index_count,
        (SELECT COUNT(*)::integer FROM information_schema.triggers WHERE trigger_schema = 'public') AS trigger_count,
        (SELECT COUNT(*)::integer FROM users) AS user_count,
        (SELECT COUNT(*)::integer FROM incident_reports) AS incident_count,
        (SELECT COUNT(*)::integer FROM incident_reports WHERE status IN ('pending', 'accepted', 'in_progress')) AS active_incident_count,
        (SELECT COUNT(*)::integer FROM backup_requests) AS dispatch_count,
        (SELECT COUNT(*)::integer FROM evacuation_areas) AS evacuation_area_count
    `);
    return rows[0];
  } finally {
    await pool.end();
  }
}

async function main() {
  const connections = await readStdinLines();
  assert.equal(connections.length, 2, 'Expected production and recovery connection strings on stdin.');
  const [production, recovery] = await Promise.all(connections.map(fingerprint));
  assert.deepEqual(recovery, production, 'Recovery branch fingerprint differs from its production recovery point.');
  console.log(JSON.stringify({ recoveryVerified: true, fingerprint: recovery }));
}

main().catch((error) => {
  console.error(`Recovery verification failed: ${error.message}`);
  process.exitCode = 1;
});
