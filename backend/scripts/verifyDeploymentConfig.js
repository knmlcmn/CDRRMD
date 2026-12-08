require('../src/config/loadEnv');

const { assertDeploymentConfig } = require('../src/config/runtimeConfig');
const { getDatabaseConnectionDiagnostics } = require('../src/config/databaseConnectionConfig');

try {
  assertDeploymentConfig();
  const database = getDatabaseConnectionDiagnostics();
  if (process.env.VERCEL && database.provider === 'neon' && database.pooledEndpoint !== true) {
    throw new Error('Vercel must use the Neon pooled connection endpoint (hostname containing -pooler).');
  }
  if (process.env.VERCEL && database.provider === 'neon' && database.sslMode !== 'verify-full') {
    throw new Error('Vercel must verify the Neon server certificate (DATABASE_URL sslmode=verify-full).');
  }
  if (!Number.isSafeInteger(database.poolMax) || database.poolMax < 1 || database.poolMax > 20) {
    throw new Error('DB_POOL_MAX must be a whole number between 1 and 20 and remain within the database plan connection allowance.');
  }
  console.log(`Production configuration is complete. Database provider=${database.provider}; pooledEndpoint=${database.pooledEndpoint ?? 'n/a'}; sslMode=${database.sslMode ?? 'default'}; processPoolMax=${database.poolMax}.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
