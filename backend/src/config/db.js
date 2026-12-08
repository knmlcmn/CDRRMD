
const { Pool } = require('pg');
const { connectionString, getDatabaseConnectionDiagnostics, poolMax } = require('./databaseConnectionConfig');

function sslConfig() {
  // Allow SSL to be explicitly disabled for local development.
  if (process.env.DB_SSL === 'false') return false;

  // Let pg honor certificate-verifying modes embedded in a hosted connection
  // string instead of weakening them with a permissive object override.
  if (connectionString) {
    try {
      if (new URL(connectionString).searchParams.has('sslmode')) return undefined;
    } catch {
      // The pool will report the malformed connection string consistently.
    }
  }

  // Enable SSL when connecting to a hosted PostgreSQL database.
  if (process.env.DB_SSL === 'true' || connectionString) {
    return {
      rejectUnauthorized: false,
    };
  }

  return undefined;
}

const ssl = sslConfig();

const pool = new Pool({
  ...(connectionString
    ? { connectionString }
    : {
        host: process.env.DB_HOST,
        port: Number(process.env.DB_PORT || 5432),
        database: process.env.DB_NAME,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
      }),

  ...(ssl === undefined ? {} : { ssl }),

  // Keep a modest pool for concurrent emergency reads without exhausting a
  // hosted PostgreSQL plan. Every value remains deployment-configurable.
  max: poolMax,

  idleTimeoutMillis: Number(process.env.DB_IDLE_TIMEOUT_MS || (process.env.VERCEL ? 10_000 : 30_000)),
  connectionTimeoutMillis: Number(process.env.DB_CONNECT_TIMEOUT_MS || 5000),
  maxLifetimeSeconds: Number(process.env.DB_MAX_LIFETIME_SECONDS || (process.env.VERCEL ? 300 : 0)),
  allowExitOnIdle: process.env.VERCEL ? true : process.env.DB_ALLOW_EXIT_ON_IDLE === 'true',
  keepAlive: true,
  application_name: 'cdrrmd-backend',
});

const MAX_WAIT_SAMPLES = 1_000;
const poolMetrics = {
  created: 0, acquired: 0, removed: 0, peakTotal: 0, peakWaiting: 0,
  checkoutRequests: 0, waitedCheckouts: 0, totalWaitMs: 0, maxWaitMs: 0,
};
const checkoutWaitSamples = [];
function samplePoolPressure() {
  poolMetrics.peakTotal = Math.max(poolMetrics.peakTotal, pool.totalCount);
  poolMetrics.peakWaiting = Math.max(poolMetrics.peakWaiting, pool.waitingCount);
}
pool.on('connect', () => { poolMetrics.created += 1; samplePoolPressure(); });
pool.on('acquire', () => { poolMetrics.acquired += 1; samplePoolPressure(); });
pool.on('remove', () => { poolMetrics.removed += 1; samplePoolPressure(); });

const originalConnect = pool.connect.bind(pool);
pool.connect = function monitoredConnect(callback) {
  const started = process.hrtime.bigint();
  const queued = pool.idleCount === 0 && pool.totalCount >= pool.options.max;
  poolMetrics.checkoutRequests += 1;
  if (queued) poolMetrics.waitedCheckouts += 1;
  samplePoolPressure();
  const observeWait = () => {
    const waitMs = Number(process.hrtime.bigint() - started) / 1e6;
    poolMetrics.totalWaitMs += waitMs;
    poolMetrics.maxWaitMs = Math.max(poolMetrics.maxWaitMs, waitMs);
    checkoutWaitSamples.push(waitMs);
    if (checkoutWaitSamples.length > MAX_WAIT_SAMPLES) checkoutWaitSamples.shift();
  };
  if (typeof callback === 'function') {
    return originalConnect((error, client, release) => {
      observeWait();
      callback(error, client, release);
    });
  }
  return originalConnect().then((client) => {
    observeWait();
    return client;
  });
};

pool.on('error', (error) => {
  console.error('Unexpected PostgreSQL pool error:', error);
});

module.exports = pool;
module.exports.getDatabaseConnectionDiagnostics = getDatabaseConnectionDiagnostics;
function waitPercentile(fraction) {
  if (!checkoutWaitSamples.length) return 0;
  const sorted = [...checkoutWaitSamples].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)];
}
module.exports.getPoolMetrics = () => ({
  ...poolMetrics,
  averageWaitMs: poolMetrics.checkoutRequests ? Number((poolMetrics.totalWaitMs / poolMetrics.checkoutRequests).toFixed(2)) : 0,
  p50WaitMs: Number(waitPercentile(0.5).toFixed(2)),
  p95WaitMs: Number(waitPercentile(0.95).toFixed(2)),
  p99WaitMs: Number(waitPercentile(0.99).toFixed(2)),
  maxWaitMs: Number(poolMetrics.maxWaitMs.toFixed(2)),
  waitSamples: checkoutWaitSamples.length,
});
