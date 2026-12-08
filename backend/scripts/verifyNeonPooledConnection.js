const { Pool } = require('pg');

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8').trim();
}

async function main() {
  const connectionString = await readStdin();
  if (!connectionString) throw new Error('A Neon connection string is required on stdin.');

  const url = new URL(connectionString);
  if (!url.hostname.endsWith('.neon.tech') || !url.hostname.includes('-pooler.')) {
    throw new Error('Neon did not return a pooled connection endpoint.');
  }

  const pool = new Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 10_000,
  });
  try {
    const result = await pool.query(`
      SELECT current_setting('server_version_num')::integer AS version,
             to_regclass('public.schema_migrations') IS NOT NULL AS has_migrations,
             (SELECT COALESCE(MAX(version), 0) FROM schema_migrations) AS schema_version,
             (SELECT COUNT(*)::integer
                FROM pg_indexes
               WHERE schemaname = 'public'
                 AND indexname IN (
                   'incident_reports_resolved_barangay_created_idx',
                   'incident_reports_resolved_created_idx',
                   'incident_reports_evacuation_cases_idx',
                   'incident_reports_reporter_active_created_idx',
                   'backup_requests_report_active_dispatch_idx',
                   'backup_requests_rescuer_active_assignment_idx',
                   'user_notifications_user_created_idx'
                 )) AS phase2_index_count
    `);
    console.log(JSON.stringify({
      provider: 'neon',
      pooledEndpoint: true,
      connectionVerified: result.rowCount === 1,
      postgresVersion: result.rows[0].version,
      hasSchemaMigrations: result.rows[0].has_migrations,
      schemaVersion: Number(result.rows[0].schema_version),
      phase2IndexCount: result.rows[0].phase2_index_count,
    }));
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(`Pooler verification failed: ${error.message}`);
  process.exitCode = 1;
});
