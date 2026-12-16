const MIGRATIONS = [
  {
    version: 1,
    name: 'normalize_barangay_references',
    sql: `
      CREATE TABLE IF NOT EXISTS barangays (
        id SMALLSERIAL PRIMARY KEY,
        code VARCHAR(32) NOT NULL,
        name VARCHAR(120) NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE UNIQUE INDEX IF NOT EXISTS barangays_code_unique_idx
        ON barangays (LOWER(code));
      CREATE UNIQUE INDEX IF NOT EXISTS barangays_name_unique_idx
        ON barangays (LOWER(name));

      INSERT INTO barangays (code, name)
      VALUES
        ('PALINGON', 'Palingon'),
        ('LINGGA', 'Lingga'),
        ('SAMPIRUHAN', 'Sampiruhan'),
        ('LOOC', 'Looc'),
        ('UWISAN', 'Uwisan'),
        ('PARIAN', 'Parian')
      ON CONFLICT DO NOTHING;

      ALTER TABLE users ADD COLUMN IF NOT EXISTS barangay_id SMALLINT;
      ALTER TABLE backup_requests ADD COLUMN IF NOT EXISTS barangay_id SMALLINT;
      ALTER TABLE barangay_boundaries ADD COLUMN IF NOT EXISTS barangay_id SMALLINT;
      ALTER TABLE evacuation_areas ADD COLUMN IF NOT EXISTS barangay_id SMALLINT;
      ALTER TABLE incident_reports ADD COLUMN IF NOT EXISTS assigned_barangay_id SMALLINT;
      ALTER TABLE user_notifications ADD COLUMN IF NOT EXISTS barangay_id SMALLINT;
      ALTER TABLE flood_sensor_alert_events ADD COLUMN IF NOT EXISTS barangay_id SMALLINT;

      UPDATE users target
      SET barangay_id = source.id
      FROM barangays source
      WHERE LOWER(BTRIM(target.barangay_name)) = LOWER(source.name)
        AND target.barangay_id IS DISTINCT FROM source.id;

      UPDATE backup_requests target
      SET barangay_id = source.id
      FROM barangays source
      WHERE LOWER(BTRIM(target.barangay_name)) = LOWER(source.name)
        AND target.barangay_id IS DISTINCT FROM source.id;

      UPDATE barangay_boundaries target
      SET barangay_id = source.id
      FROM barangays source
      WHERE LOWER(BTRIM(target.barangay_name)) = LOWER(source.name)
        AND target.barangay_id IS DISTINCT FROM source.id;

      UPDATE evacuation_areas target
      SET barangay_id = source.id
      FROM barangays source
      WHERE LOWER(BTRIM(target.barangay)) = LOWER(source.name)
        AND target.barangay_id IS DISTINCT FROM source.id;

      UPDATE incident_reports target
      SET assigned_barangay_id = source.id
      FROM barangays source
      WHERE LOWER(BTRIM(target.assigned_barangay)) = LOWER(source.name)
        AND target.assigned_barangay_id IS DISTINCT FROM source.id;

      UPDATE user_notifications target
      SET barangay_id = source.id
      FROM barangays source
      WHERE LOWER(BTRIM(target.barangay_name)) = LOWER(source.name)
        AND target.barangay_id IS DISTINCT FROM source.id;

      UPDATE flood_sensor_alert_events target
      SET barangay_id = source.id
      FROM barangays source
      WHERE LOWER(BTRIM(target.barangay_name)) = LOWER(source.name)
        AND target.barangay_id IS DISTINCT FROM source.id;

      DO $$
      DECLARE
        item RECORD;
      BEGIN
        FOR item IN
          SELECT * FROM (VALUES
            ('users', 'users_barangay_id_fkey', 'barangay_id'),
            ('backup_requests', 'backup_requests_barangay_id_fkey', 'barangay_id'),
            ('barangay_boundaries', 'barangay_boundaries_barangay_id_fkey', 'barangay_id'),
            ('evacuation_areas', 'evacuation_areas_barangay_id_fkey', 'barangay_id'),
            ('incident_reports', 'incident_reports_assigned_barangay_id_fkey', 'assigned_barangay_id'),
            ('user_notifications', 'user_notifications_barangay_id_fkey', 'barangay_id'),
            ('flood_sensor_alert_events', 'flood_sensor_alert_events_barangay_id_fkey', 'barangay_id')
          ) AS definitions(table_name, constraint_name, column_name)
        LOOP
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = item.constraint_name) THEN
            EXECUTE format(
              'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES barangays(id) ON DELETE RESTRICT NOT VALID',
              item.table_name,
              item.constraint_name,
              item.column_name
            );
          END IF;
          EXECUTE format('ALTER TABLE %I VALIDATE CONSTRAINT %I', item.table_name, item.constraint_name);
        END LOOP;
      END $$;

      CREATE INDEX IF NOT EXISTS users_barangay_id_idx ON users (barangay_id) WHERE barangay_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS backup_requests_barangay_created_idx ON backup_requests (barangay_id, created_at DESC);
      CREATE UNIQUE INDEX IF NOT EXISTS barangay_boundaries_barangay_id_unique_idx ON barangay_boundaries (barangay_id);
      CREATE INDEX IF NOT EXISTS evacuation_areas_barangay_id_idx ON evacuation_areas (barangay_id, is_active);
      CREATE INDEX IF NOT EXISTS incident_reports_assigned_barangay_id_idx ON incident_reports (assigned_barangay_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS user_notifications_barangay_id_idx ON user_notifications (barangay_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS flood_sensor_events_barangay_id_idx ON flood_sensor_alert_events (barangay_id, created_at DESC);

      CREATE OR REPLACE FUNCTION sync_barangay_reference()
      RETURNS TRIGGER
      LANGUAGE plpgsql
      AS $$
      DECLARE
        legacy_name TEXT;
        canonical_id SMALLINT;
      BEGIN
        legacy_name := to_jsonb(NEW) ->> TG_ARGV[0];
        IF legacy_name IS NULL OR BTRIM(legacy_name) = '' THEN
          RETURN NEW;
        END IF;

        SELECT id INTO canonical_id
        FROM barangays
        WHERE LOWER(name) = LOWER(BTRIM(legacy_name)) AND is_active = TRUE
        LIMIT 1;

        IF canonical_id IS NOT NULL THEN
          NEW := jsonb_populate_record(NEW, jsonb_build_object(TG_ARGV[1], canonical_id));
        END IF;
        RETURN NEW;
      END;
      $$;

      DROP TRIGGER IF EXISTS users_sync_barangay_reference ON users;
      CREATE TRIGGER users_sync_barangay_reference
        BEFORE INSERT OR UPDATE OF barangay_name ON users
        FOR EACH ROW EXECUTE FUNCTION sync_barangay_reference('barangay_name', 'barangay_id');

      DROP TRIGGER IF EXISTS backup_requests_sync_barangay_reference ON backup_requests;
      CREATE TRIGGER backup_requests_sync_barangay_reference
        BEFORE INSERT OR UPDATE OF barangay_name ON backup_requests
        FOR EACH ROW EXECUTE FUNCTION sync_barangay_reference('barangay_name', 'barangay_id');

      DROP TRIGGER IF EXISTS barangay_boundaries_sync_barangay_reference ON barangay_boundaries;
      CREATE TRIGGER barangay_boundaries_sync_barangay_reference
        BEFORE INSERT OR UPDATE OF barangay_name ON barangay_boundaries
        FOR EACH ROW EXECUTE FUNCTION sync_barangay_reference('barangay_name', 'barangay_id');

      DROP TRIGGER IF EXISTS evacuation_areas_sync_barangay_reference ON evacuation_areas;
      CREATE TRIGGER evacuation_areas_sync_barangay_reference
        BEFORE INSERT OR UPDATE OF barangay ON evacuation_areas
        FOR EACH ROW EXECUTE FUNCTION sync_barangay_reference('barangay', 'barangay_id');

      DROP TRIGGER IF EXISTS incident_reports_sync_barangay_reference ON incident_reports;
      CREATE TRIGGER incident_reports_sync_barangay_reference
        BEFORE INSERT OR UPDATE OF assigned_barangay ON incident_reports
        FOR EACH ROW EXECUTE FUNCTION sync_barangay_reference('assigned_barangay', 'assigned_barangay_id');

      DROP TRIGGER IF EXISTS user_notifications_sync_barangay_reference ON user_notifications;
      CREATE TRIGGER user_notifications_sync_barangay_reference
        BEFORE INSERT OR UPDATE OF barangay_name ON user_notifications
        FOR EACH ROW EXECUTE FUNCTION sync_barangay_reference('barangay_name', 'barangay_id');

      DROP TRIGGER IF EXISTS flood_sensor_events_sync_barangay_reference ON flood_sensor_alert_events;
      CREATE TRIGGER flood_sensor_events_sync_barangay_reference
        BEFORE INSERT OR UPDATE OF barangay_name ON flood_sensor_alert_events
        FOR EACH ROW EXECUTE FUNCTION sync_barangay_reference('barangay_name', 'barangay_id');
    `,
  },
  {
    version: 2,
    name: 'enforce_workflow_domains_and_query_indexes',
    sql: `
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_role_valid') THEN
          ALTER TABLE users ADD CONSTRAINT users_role_valid
            CHECK (role IN ('admin', 'user', 'barangay', 'rescuer', 'barangay_rescuer')) NOT VALID;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'incident_reports_type_valid') THEN
          ALTER TABLE incident_reports ADD CONSTRAINT incident_reports_type_valid
            CHECK (report_type IN ('flood', 'rescue')) NOT VALID;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'incident_reports_status_valid') THEN
          ALTER TABLE incident_reports ADD CONSTRAINT incident_reports_status_valid
            CHECK (status IN ('pending', 'accepted', 'in_progress', 'resolved', 'declined')) NOT VALID;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'backup_requests_dispatch_type_valid') THEN
          ALTER TABLE backup_requests ADD CONSTRAINT backup_requests_dispatch_type_valid
            CHECK (dispatch_type IN ('cddrmd_backup', 'barangay_responder')) NOT VALID;
        END IF;
      END $$;

      ALTER TABLE users VALIDATE CONSTRAINT users_role_valid;
      ALTER TABLE incident_reports VALIDATE CONSTRAINT incident_reports_type_valid;
      ALTER TABLE incident_reports VALIDATE CONSTRAINT incident_reports_status_valid;
      ALTER TABLE backup_requests VALIDATE CONSTRAINT backup_requests_dispatch_type_valid;

      CREATE INDEX IF NOT EXISTS backup_requests_created_at_idx ON backup_requests (created_at DESC);
      CREATE INDEX IF NOT EXISTS flood_sensor_events_created_at_idx ON flood_sensor_alert_events (created_at DESC);
    `,
  },
  {
    version: 3,
    name: 'retire_empty_legacy_evacuation_tables',
    sql: `
      DO $$
      DECLARE
        table_name TEXT;
        contains_rows BOOLEAN;
      BEGIN
        FOREACH table_name IN ARRAY ARRAY[
          'evacuation_admissions',
          'evacuation_count_logs',
          'evacuation_departures'
        ]
        LOOP
          IF to_regclass('public.' || table_name) IS NOT NULL THEN
            EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I LIMIT 1)', table_name)
              INTO contains_rows;

            IF contains_rows THEN
              RAISE NOTICE 'Keeping legacy table % because it contains data', table_name;
            ELSE
              EXECUTE format('DROP TABLE %I', table_name);
            END IF;
          END IF;
        END LOOP;
      END $$;
    `,
  },
  {
    version: 4,
    name: 'optimize_frequent_incident_reads',
    sql: `
      CREATE INDEX IF NOT EXISTS incident_reports_created_at_idx
        ON incident_reports (created_at DESC);
      CREATE INDEX IF NOT EXISTS incident_reports_type_created_at_idx
        ON incident_reports (report_type, created_at DESC);
    `,
  },
  {
    version: 5,
    name: 'repair_swapped_barangay_passwords',
    sql: `
      UPDATE users
      SET password_hash = barangay_name,
          barangay_name = password_hash
      WHERE role = 'barangay'
        AND LOWER(password_hash) IN ('palingon', 'lingga', 'sampiruhan', 'looc', 'uwisan', 'parian')
        AND LEFT(barangay_name, 4) IN ('$2a$', '$2b$', '$2y$');
    `,
  },
  {
    version: 6,
    name: 'reset_evacuation_occupancy_on_incident_truncate',
    sql: `
      CREATE OR REPLACE FUNCTION reset_evacuation_occupancy()
      RETURNS TRIGGER
      LANGUAGE plpgsql
      AS $$
      BEGIN
        UPDATE evacuation_areas
        SET evacuees = 0
        WHERE evacuees <> 0;
        RETURN NULL;
      END;
      $$;

      DROP TRIGGER IF EXISTS incident_reports_reset_evacuation_occupancy ON incident_reports;
      CREATE TRIGGER incident_reports_reset_evacuation_occupancy
        AFTER TRUNCATE ON incident_reports
        FOR EACH STATEMENT EXECUTE FUNCTION reset_evacuation_occupancy();
    `,
  },
  {
    version: 7,
    name: 'allow_staff_account_deletion_with_authored_content',
    sql: `
      ALTER TABLE alerts
        DROP CONSTRAINT IF EXISTS alerts_posted_by_fkey;
      ALTER TABLE alerts
        ADD CONSTRAINT alerts_posted_by_fkey
        FOREIGN KEY (posted_by) REFERENCES users(id) ON DELETE SET NULL;

      ALTER TABLE announcements
        DROP CONSTRAINT IF EXISTS announcements_posted_by_fkey;
      ALTER TABLE announcements
        ADD CONSTRAINT announcements_posted_by_fkey
        FOREIGN KEY (posted_by) REFERENCES users(id) ON DELETE SET NULL;
    `,
  },
  {
    version: 8,
    name: 'optimize_emergency_and_notification_queries',
    sql: `
      CREATE INDEX IF NOT EXISTS incident_reports_active_type_created_idx
        ON incident_reports (report_type, status, created_at DESC)
        WHERE status IN ('pending', 'accepted', 'in_progress');

      CREATE INDEX IF NOT EXISTS incident_reports_assigned_active_created_idx
        ON incident_reports (assigned_barangay_id, status, created_at DESC)
        WHERE assigned_barangay_id IS NOT NULL
          AND status IN ('pending', 'accepted', 'in_progress');

      CREATE INDEX IF NOT EXISTS incident_reports_incoming_evacuees_idx
        ON incident_reports (evacuation_area_id, status)
        INCLUDE (evacuees_reserved)
        WHERE report_type = 'rescue'
          AND evacuation_area_id IS NOT NULL
          AND evacuation_arrived_at IS NULL
          AND status IN ('accepted', 'in_progress');

      CREATE INDEX IF NOT EXISTS user_notifications_unread_created_idx
        ON user_notifications (user_id, created_at DESC)
        WHERE read_at IS NULL;

      CREATE INDEX IF NOT EXISTS users_active_role_barangay_idx
        ON users (role, barangay_id, id)
        WHERE is_archived = FALSE;

      CREATE INDEX IF NOT EXISTS evacuation_areas_active_name_idx
        ON evacuation_areas (name)
        WHERE is_active = TRUE;
    `,
  },
  {
    version: 9,
    name: 'add_resident_push_notification_delivery',
    sql: `
      CREATE TABLE IF NOT EXISTS user_device_push_tokens (
        id BIGSERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expo_push_token VARCHAR(255) NOT NULL UNIQUE,
        platform VARCHAR(20) NOT NULL CHECK (platform IN ('android', 'ios')),
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        last_registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      ALTER TABLE user_notifications ADD COLUMN IF NOT EXISTS push_attempted_at TIMESTAMPTZ;
      ALTER TABLE user_notifications ADD COLUMN IF NOT EXISTS push_sent_at TIMESTAMPTZ;
      ALTER TABLE user_notifications ADD COLUMN IF NOT EXISTS push_error TEXT;

      CREATE INDEX IF NOT EXISTS user_device_push_tokens_user_active_idx
        ON user_device_push_tokens (user_id, is_active);
      CREATE INDEX IF NOT EXISTS user_notifications_pending_flood_push_idx
        ON user_notifications (created_at)
        WHERE category = 'flood_sensor' AND push_sent_at IS NULL;
    `,
  },
  {
    version: 10,
    name: 'add_outside_area_rescue_and_pickup_inference_state',
    sql: `
      ALTER TABLE incident_reports
        ADD COLUMN IF NOT EXISTS outside_normal_service_area BOOLEAN NOT NULL DEFAULT FALSE;

      ALTER TABLE backup_requests
        ADD COLUMN IF NOT EXISTS pickup_proximity_started_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS pickup_proximity_sample_count INTEGER NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS pickup_last_observed_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS pickup_last_latitude DOUBLE PRECISION,
        ADD COLUMN IF NOT EXISTS pickup_last_longitude DOUBLE PRECISION,
        ADD COLUMN IF NOT EXISTS pickup_last_accuracy_m DOUBLE PRECISION;

      CREATE INDEX IF NOT EXISTS incident_reports_outside_service_area_idx
        ON incident_reports (assigned_barangay_id, created_at DESC)
        WHERE outside_normal_service_area = TRUE;

      CREATE OR REPLACE FUNCTION prevent_rescue_report_location_change()
      RETURNS TRIGGER AS $$
      BEGIN
        IF OLD.report_type = 'rescue'
          AND (NEW.latitude IS DISTINCT FROM OLD.latitude
            OR NEW.longitude IS DISTINCT FROM OLD.longitude) THEN
          RAISE EXCEPTION 'Reported rescue coordinates are immutable';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS incident_reports_immutable_rescue_location ON incident_reports;
      CREATE TRIGGER incident_reports_immutable_rescue_location
        BEFORE UPDATE OF latitude, longitude ON incident_reports
        FOR EACH ROW EXECUTE FUNCTION prevent_rescue_report_location_change();
    `,
  },
  {
    version: 11,
    name: 'add_current_barangay_population_records',
    sql: `
      CREATE TABLE IF NOT EXISTS barangay_population_records (
        barangay_id SMALLINT PRIMARY KEY REFERENCES barangays(id) ON DELETE RESTRICT,
        population INTEGER NOT NULL CHECK (population >= 0),
        households INTEGER NOT NULL CHECK (households >= 0 AND households <= population),
        land_area_hectares NUMERIC(10, 2) NOT NULL CHECK (land_area_hectares > 0),
        data_year SMALLINT NOT NULL CHECK (data_year BETWEEN 1900 AND 2100),
        data_source TEXT NOT NULL CHECK (BTRIM(data_source) <> ''),
        density_persons_per_square_kilometer NUMERIC(14, 2)
          GENERATED ALWAYS AS (ROUND(population::numeric / (land_area_hectares / 100), 2)) STORED,
        density_classification TEXT
          GENERATED ALWAYS AS (
            CASE
              WHEN population::numeric / (land_area_hectares / 100) >= 30000 THEN 'Very High'
              WHEN population::numeric / (land_area_hectares / 100) >= 20000 THEN 'High'
              WHEN population::numeric / (land_area_hectares / 100) >= 15000 THEN 'Elevated'
              WHEN population::numeric / (land_area_hectares / 100) >= 10000 THEN 'Moderate'
              ELSE 'Low'
            END
          ) STORED,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL
      );

      INSERT INTO barangay_population_records
        (barangay_id, population, households, land_area_hectares, data_year, data_source)
      SELECT b.id, seed.population, seed.households, seed.land_area_hectares, 2026,
             'City Social Services Department'
      FROM (VALUES
        ('Parian', 31735, 9254, 112.0::numeric),
        ('Looc', 33300, 9691, 179.1::numeric),
        ('Uwisan', 3689, 1027, 78.0::numeric),
        ('Palingon', 6518, 1814, 15.3::numeric),
        ('Lingga', 7690, 2140, 45.0::numeric),
        ('Sampiruhan', 11754, 3271, 81.0::numeric)
      ) AS seed(barangay_name, population, households, land_area_hectares)
      JOIN barangays b ON LOWER(b.name) = LOWER(seed.barangay_name)
      ON CONFLICT (barangay_id) DO NOTHING;

      CREATE INDEX IF NOT EXISTS barangay_population_updated_at_idx
        ON barangay_population_records (updated_at DESC);
    `,
  },
  {
    version: 12,
    name: 'enforce_phase1_concurrency_idempotency',
    sql: `
      ALTER TABLE incident_reports
        ADD COLUMN IF NOT EXISTS submission_idempotency_key VARCHAR(128);

      CREATE UNIQUE INDEX IF NOT EXISTS incident_reports_active_rescue_submission_unique_idx
        ON incident_reports (reported_by, submission_idempotency_key)
        WHERE report_type = 'rescue'
          AND submission_idempotency_key IS NOT NULL
          AND status IN ('pending', 'accepted', 'in_progress');

      ALTER TABLE user_notifications
        ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(200),
        ADD COLUMN IF NOT EXISTS push_claim_token VARCHAR(64),
        ADD COLUMN IF NOT EXISTS push_claimed_at TIMESTAMPTZ;

      CREATE UNIQUE INDEX IF NOT EXISTS user_notifications_idempotency_key_unique_idx
        ON user_notifications (idempotency_key)
        WHERE idempotency_key IS NOT NULL;

      CREATE INDEX IF NOT EXISTS user_notifications_push_claim_idx
        ON user_notifications (push_claimed_at, created_at)
        WHERE category = 'flood_sensor' AND push_sent_at IS NULL;
    `,
  },
  {
    version: 13,
    name: 'bind_idempotency_keys_to_rescue_payloads',
    sql: `
      ALTER TABLE incident_reports
        ADD COLUMN IF NOT EXISTS submission_payload_hash VARCHAR(64);
    `,
  },
  {
    version: 14,
    name: 'optimize_phase2_polling_history_and_capacity_queries',
    sql: `
      CREATE INDEX IF NOT EXISTS incident_reports_resolved_barangay_created_idx
        ON incident_reports (assigned_barangay_id, created_at DESC, id DESC)
        WHERE status = 'resolved';

      CREATE INDEX IF NOT EXISTS incident_reports_resolved_created_idx
        ON incident_reports (created_at DESC, id DESC)
        WHERE status = 'resolved';

      CREATE INDEX IF NOT EXISTS incident_reports_evacuation_cases_idx
        ON incident_reports (evacuation_area_id, created_at DESC, id DESC)
        INCLUDE (status, evacuation_arrived_at, departure_requested_at, departure_confirmed_at)
        WHERE report_type = 'rescue' AND evacuation_area_id IS NOT NULL;

      CREATE INDEX IF NOT EXISTS incident_reports_reporter_active_created_idx
        ON incident_reports (reported_by, created_at DESC)
        INCLUDE (location, latitude, longitude, submission_idempotency_key)
        WHERE status IN ('pending', 'accepted', 'in_progress');

      CREATE INDEX IF NOT EXISTS backup_requests_report_active_dispatch_idx
        ON backup_requests (report_id, dispatch_type, assigned_at DESC, id DESC)
        INCLUDE (assigned_rescuer_id, responder_acknowledged_at, picked_up_at)
        WHERE arrived_at IS NULL AND declined_at IS NULL;

      CREATE INDEX IF NOT EXISTS backup_requests_rescuer_active_assignment_idx
        ON backup_requests (assigned_rescuer_id, dispatch_type, assigned_at, id)
        WHERE arrived_at IS NULL AND declined_at IS NULL;

      CREATE INDEX IF NOT EXISTS user_notifications_user_created_idx
        ON user_notifications (user_id, created_at DESC);
    `,
  },
  {
    version: 15,
    name: 'persist_rescue_route_phase',
    sql: `
      ALTER TABLE backup_requests
        ADD COLUMN IF NOT EXISTS route_to_evacuation_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS route_arrival_sample_count INTEGER NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS route_arrival_last_observed_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS route_arrival_last_latitude DOUBLE PRECISION,
        ADD COLUMN IF NOT EXISTS route_arrival_last_longitude DOUBLE PRECISION,
        ADD COLUMN IF NOT EXISTS route_arrival_last_accuracy_m DOUBLE PRECISION;

      ALTER TABLE incident_reports
        ADD COLUMN IF NOT EXISTS location_captured_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS location_accuracy_m DOUBLE PRECISION;
    `,
  },
];

const DEFAULT_ADVISORY_LOCK_TIMEOUT_MS = 5_000;
const DEFAULT_MIGRATION_STATEMENT_TIMEOUT_MS = 30_000;

function positiveTimeout(value, fallback) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

async function runSchemaMigrations(pool, options = {}) {
  const advisoryLockTimeoutMs = positiveTimeout(
    options.advisoryLockTimeoutMs,
    DEFAULT_ADVISORY_LOCK_TIMEOUT_MS,
  );
  const migrationStatementTimeoutMs = positiveTimeout(
    options.migrationStatementTimeoutMs,
    DEFAULT_MIGRATION_STATEMENT_TIMEOUT_MS,
  );

  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name VARCHAR(160) NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  for (const migration of MIGRATIONS) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // PostgreSQL lock_timeout does not bound advisory-lock waits. Apply a
      // shorter statement timeout specifically around acquisition, then
      // restore the per-migration statement timeout after the lock is held.
      await client.query("SELECT set_config('statement_timeout', $1, true)", [`${advisoryLockTimeoutMs}ms`]);
      await client.query("SELECT pg_advisory_xact_lock(hashtext('cddrmd_schema_migrations'))");
      await client.query("SELECT set_config('statement_timeout', $1, true)", [`${migrationStatementTimeoutMs}ms`]);
      await client.query("SELECT set_config('lock_timeout', $1, true)", [`${advisoryLockTimeoutMs}ms`]);
      const alreadyApplied = await client.query(
        'SELECT 1 FROM schema_migrations WHERE version = $1',
        [migration.version],
      );
      if (alreadyApplied.rowCount === 0) {
        await client.query(migration.sql);
        await client.query(
          'INSERT INTO schema_migrations (version, name) VALUES ($1, $2)',
          [migration.version, migration.name],
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      error.message = `Schema migration ${migration.version} (${migration.name}) failed: ${error.message}`;
      throw error;
    } finally {
      client.release();
    }
  }
}

module.exports = runSchemaMigrations;
module.exports.MIGRATIONS = MIGRATIONS;
module.exports.DEFAULT_ADVISORY_LOCK_TIMEOUT_MS = DEFAULT_ADVISORY_LOCK_TIMEOUT_MS;
module.exports.DEFAULT_MIGRATION_STATEMENT_TIMEOUT_MS = DEFAULT_MIGRATION_STATEMENT_TIMEOUT_MS;

