const connectionString = process.env.DATABASE_URL || process.env.POSTGRES_URL;
const poolMax = Number(process.env.DB_POOL_MAX || (process.env.VERCEL ? 2 : 10));

function connectionHost() {
  if (!connectionString) return String(process.env.DB_HOST || '').trim().toLowerCase();
  try {
    return new URL(connectionString).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function connectionSslMode() {
  if (!connectionString) return null;
  try {
    return new URL(connectionString).searchParams.get('sslmode');
  } catch {
    return null;
  }
}

function getDatabaseConnectionDiagnostics() {
  const host = connectionHost();
  const neon = host.endsWith('.neon.tech');
  return {
    provider: neon ? 'neon' : 'postgresql',
    pooledEndpoint: neon ? host.includes('-pooler.') : null,
    sslMode: connectionSslMode(),
    poolMax,
    idleTimeoutMillis: Number(process.env.DB_IDLE_TIMEOUT_MS || (process.env.VERCEL ? 10_000 : 30_000)),
    connectionTimeoutMillis: Number(process.env.DB_CONNECT_TIMEOUT_MS || 5000),
  };
}

module.exports = { connectionString, getDatabaseConnectionDiagnostics, poolMax };
