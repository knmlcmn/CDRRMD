const APPROVED_PERFORMANCE_API_ORIGIN = 'https://cdrrmd-backend-staging.vercel.app';
const FORBIDDEN_PRODUCTION_API_ORIGIN = 'https://cdrrmd-backend.vercel.app';

module.exports = ({ config: baseConfig }) => {
  if (process.env.CDRRMD_PERFORMANCE_TEST !== 'true') {
    return baseConfig;
  }

  const apiUrl = String(process.env.EXPO_PUBLIC_API_URL || '').trim();
  const expectedApiHost = String(process.env.CDRRMD_EXPECTED_STAGING_API_HOST || '').trim().toLowerCase();
  const firebaseUrl = String(process.env.EXPO_PUBLIC_FIREBASE_DATABASE_URL || '').trim();
  const expectedFirebaseHost = String(process.env.CDRRMD_EXPECTED_STAGING_FIREBASE_HOST || '').trim().toLowerCase();
  const productionFirebaseHost = 'capstone-4de76-default-rtdb.asia-southeast1.firebasedatabase.app';
  let api;
  let firebase;
  try {
    api = new URL(apiUrl);
    firebase = new URL(firebaseUrl);
  } catch {
    throw new Error('Performance Test builds require valid staging API and Firebase URLs.');
  }
  if (api.origin === FORBIDDEN_PRODUCTION_API_ORIGIN) {
    throw new Error('Performance Test builds cannot use the production API origin.');
  }
  if (
    api.origin !== APPROVED_PERFORMANCE_API_ORIGIN
    || ![APPROVED_PERFORMANCE_API_ORIGIN, `${APPROVED_PERFORMANCE_API_ORIGIN}/`].includes(apiUrl)
    || api.username
    || api.password
    || api.pathname !== '/'
    || api.search
    || api.hash
    || expectedApiHost !== new URL(APPROVED_PERFORMANCE_API_ORIGIN).hostname
  ) {
    throw new Error('Performance Test API must use the exact approved staging origin.');
  }
  if (
    firebase.protocol !== 'https:'
    || !expectedFirebaseHost
    || firebase.hostname.toLowerCase() !== expectedFirebaseHost
    || firebase.hostname.toLowerCase() === productionFirebaseHost
  ) {
    throw new Error('Performance Test Firebase must use the explicitly approved non-production host.');
  }

  // A separate application ID keeps the installed production APK and all of
  // its private data untouched. The production Firebase client is registered
  // only for ph.gov.calambacity.cdrrmd, so intentionally omit that binding
  // from this diagnostic variant instead of modifying google-services.json.
  const { googleServicesFile: _productionFirebaseConfig, ...performanceAndroid } = baseConfig.android;

  return {
    ...baseConfig,
    name: 'CDRRMD Performance Test',
    android: {
      ...performanceAndroid,
      package: 'ph.gov.calambacity.cdrrmd.performance',
      versionCode: 1,
    },
    updates: {
      enabled: false,
      checkAutomatically: 'NEVER',
      fallbackToCacheTimeout: 0,
    },
    extra: {
      ...baseConfig.extra,
      performanceTest: true,
    },
  };
};
