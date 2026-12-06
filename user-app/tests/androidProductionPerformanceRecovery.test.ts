import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchBestRoadRoute } from '../src/services/routingService.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = (path: string) => readFile(resolve(root, path), 'utf8');

test('logout exposes the login screen before storage and push cleanup settle', async () => {
  const app = await source('App.tsx');
  const logout = app.slice(app.indexOf('function performLogout()'), app.indexOf('function requestLogout()'));
  assert.ok(logout.indexOf('setSession(null)') < logout.indexOf('Promise.allSettled'));
  assert.match(logout, /unregisterResidentPushNotifications\(previousSession\.token\)/);
  assert.doesNotMatch(logout, /await unregisterResidentPushNotifications/);
});

test('weather opens from the last snapshot while one shared refresh runs', async () => {
  const [screen, service] = await Promise.all([
    source('src/screens/WeatherScreen.tsx'),
    source('src/services/weatherService.ts'),
  ]);
  assert.match(screen, /useState\(\(\) => getCityWeatherSnapshot\(\)\)/);
  assert.match(screen, /useState<WeatherResponse \| null>\(\(\) => initialSnapshot\.data\)/);
  assert.match(service, /createWeatherSnapshotStore/);
});

test('SOS renders its shell first and defers map HTML without weakening emergency GPS', async () => {
  const screen = await source('src/screens/RescueMapScreen.tsx');
  assert.doesNotMatch(screen, /if \(loading \|\| !userLocation \|\| !mapHtml\)/);
  assert.match(screen, /InteractionManager\.runAfterInteractions/);
  assert.match(screen, /if \(userLocation && mapVisualReady && !initialMapHtmlRef\.current\)/);
  assert.match(screen, /requireEmergencyRoutingLocation\(\)/);
  assert.match(screen, /setRequestStarted\(true\)[\s\S]*setRoutingRecommendation\(true\)/);
});

test('single eligible evacuation center skips the redundant OSRM table request', async () => {
  const originalFetch = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async (input) => {
    urls.push(String(input));
    return {
      ok: true,
      status: 200,
      json: async () => ({
        routes: [{ distance: 2_000, duration: 300, geometry: { coordinates: [[121.1, 14.2], [121.2, 14.3]] } }],
        waypoints: [{ distance: 0 }, { distance: 0 }],
      }),
    } as Response;
  }) as typeof fetch;
  try {
    const route = await fetchBestRoadRoute(
      { latitude: 14.2, longitude: 121.1 },
      [{ id: 'center', latitude: 14.3, longitude: 121.2 }],
      3,
    );
    assert.equal(route?.destinationId, 'center');
    assert.equal(urls.length, 1);
    assert.match(urls[0], /\/route\/v1\/driving\//);
    assert.doesNotMatch(urls[0], /\/table\/v1\/driving\//);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
