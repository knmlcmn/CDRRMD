import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const configure = require('../app.config.js');
const baseConfig = {
  name: 'CDRRMD',
  android: { package: 'ph.gov.calambacity.cdrrmd', googleServicesFile: './google-services.json' },
  updates: { enabled: true, checkAutomatically: 'ON_LOAD' },
};

const validPerformanceEnvironment = {
  CDRRMD_PERFORMANCE_TEST: 'true',
  EXPO_PUBLIC_API_URL: 'https://cdrrmd-backend-staging.vercel.app',
  CDRRMD_EXPECTED_STAGING_API_HOST: 'cdrrmd-backend-staging.vercel.app',
  EXPO_PUBLIC_FIREBASE_DATABASE_URL: 'https://cdrrmd-staging-test-default-rtdb.asia-southeast1.firebasedatabase.app',
  CDRRMD_EXPECTED_STAGING_FIREBASE_HOST: 'cdrrmd-staging-test-default-rtdb.asia-southeast1.firebasedatabase.app',
};

const environmentNames = Object.keys(validPerformanceEnvironment);

function withEnvironment(values: Record<string, string>, callback: () => void) {
  const names = Array.from(new Set([...environmentNames, ...Object.keys(values)]));
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  try {
    names.forEach((name) => delete process.env[name]);
    Object.assign(process.env, values);
    callback();
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

test('performance build accepts the exact approved staging API origin', () => {
  withEnvironment(validPerformanceEnvironment, () => {
    const result = configure({ config: baseConfig });
    assert.equal(result.android.package, 'ph.gov.calambacity.cdrrmd.performance');
    assert.equal(result.android.googleServicesFile, undefined);
    assert.equal(result.updates.enabled, false);
  });
});

test('EAS performance profile pins the approved API independently of preview variables', () => {
  const eas = JSON.parse(readFileSync(`${import.meta.dirname}/../eas.json`, 'utf8'));
  assert.equal(eas.build.performance.env.EXPO_PUBLIC_API_URL, 'https://cdrrmd-backend-staging.vercel.app');
  assert.equal(eas.build.performance.env.CDRRMD_EXPECTED_STAGING_API_HOST, 'cdrrmd-backend-staging.vercel.app');
});

test('performance build rejects the production API origin', () => {
  withEnvironment({
    ...validPerformanceEnvironment,
    EXPO_PUBLIC_API_URL: 'https://cdrrmd-backend.vercel.app',
  }, () => assert.throws(() => configure({ config: baseConfig }), /production API origin/i));
});

test('performance build rejects production API even when both environment values agree', () => {
  withEnvironment({
    ...validPerformanceEnvironment,
    EXPO_PUBLIC_API_URL: 'https://cdrrmd-backend.vercel.app',
    CDRRMD_EXPECTED_STAGING_API_HOST: 'cdrrmd-backend.vercel.app',
  }, () => assert.throws(() => configure({ config: baseConfig }), /production API origin/i));
});

test('performance build rejects an arbitrary third-party API origin', () => {
  withEnvironment({
    ...validPerformanceEnvironment,
    EXPO_PUBLIC_API_URL: 'https://api.example.test',
    CDRRMD_EXPECTED_STAGING_API_HOST: 'api.example.test',
  }, () => assert.throws(() => configure({ config: baseConfig }), /exact approved staging origin/i));
});

test('performance build rejects HTTP and malformed API URLs', () => {
  for (const apiUrl of ['http://cdrrmd-backend-staging.vercel.app', 'not-a-url']) {
    withEnvironment({ ...validPerformanceEnvironment, EXPO_PUBLIC_API_URL: apiUrl }, () => {
      assert.throws(() => configure({ config: baseConfig }), /approved staging origin|valid staging API/i);
    });
  }
});

test('performance build rejects API ports, credentials, paths, queries, and fragments', () => {
  for (const apiUrl of [
    'https://cdrrmd-backend-staging.vercel.app:443',
    'https://cdrrmd-backend-staging.vercel.app:444',
    'https://user:password@cdrrmd-backend-staging.vercel.app',
    'https://cdrrmd-backend-staging.vercel.app/api',
    'https://cdrrmd-backend-staging.vercel.app?target=other',
    'https://cdrrmd-backend-staging.vercel.app#other',
  ]) {
    withEnvironment({ ...validPerformanceEnvironment, EXPO_PUBLIC_API_URL: apiUrl }, () => {
      assert.throws(() => configure({ config: baseConfig }), /exact approved staging origin/i);
    });
  }
});

test('performance build rejects production Firebase', () => {
  withEnvironment({
    ...validPerformanceEnvironment,
    EXPO_PUBLIC_FIREBASE_DATABASE_URL: 'https://capstone-4de76-default-rtdb.asia-southeast1.firebasedatabase.app',
    CDRRMD_EXPECTED_STAGING_FIREBASE_HOST: 'capstone-4de76-default-rtdb.asia-southeast1.firebasedatabase.app',
  }, () => assert.throws(() => configure({ config: baseConfig }), /non-production host/i));
});

test('performance build rejects missing Firebase instead of using the production fallback', () => {
  withEnvironment({
    ...validPerformanceEnvironment,
    EXPO_PUBLIC_FIREBASE_DATABASE_URL: '',
  }, () => assert.throws(() => configure({ config: baseConfig }), /valid staging API and Firebase URLs/i));
});

test('production build configuration remains unchanged', () => {
  withEnvironment({
    ...validPerformanceEnvironment,
    CDRRMD_PERFORMANCE_TEST: 'false',
    EXPO_PUBLIC_API_URL: 'https://cdrrmd-backend.vercel.app',
  }, () => {
    const result = configure({ config: baseConfig });
    assert.strictEqual(result, baseConfig);
    assert.equal(result.android.package, 'ph.gov.calambacity.cdrrmd');
    assert.equal(result.android.googleServicesFile, './google-services.json');
    assert.equal(result.updates.enabled, true);
  });
});
