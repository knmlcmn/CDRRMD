import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const screenPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../src/screens/RescueMapScreen.tsx',
);

test('Resident Web loads the saved center route only after report creation', async () => {
  const screen = await readFile(screenPath, 'utf8');
  const submit = screen.slice(
    screen.indexOf('async function handleSubmitRescue'),
    screen.indexOf('function statusLabel'),
  );

  assert.ok(submit.indexOf("api.post('/reports'") < submit.indexOf('loadSubmittedWebRoute('));
  assert.match(submit, /createdReport\?\.evacuation_area_id \?\? refreshedSelected\.id/);
  assert.match(submit, /loadSubmittedWebRoute\(createdReportId, submissionLocation, savedArea\)/);
  assert.match(screen, /if \(Platform\.OS !== 'web'\) return/);
  assert.match(screen, /Platform\.OS === 'web' \? submittedEvacuationRoute : null/);
});

test('normal and water-alert submissions share the post-submit route path', async () => {
  const screen = await readFile(screenPath, 'utf8');
  const submit = screen.slice(
    screen.indexOf('async function handleSubmitRescue'),
    screen.indexOf('function statusLabel'),
  );

  assert.match(submit, /const hasVerifiedAlertProof = Number\.isInteger\(floodAlertNotificationId\)/);
  assert.match(submit, /floodAlertNotificationId: hasVerifiedAlertProof \? floodAlertNotificationId : null/);
  assert.equal((submit.match(/loadSubmittedWebRoute\(/g) || []).length, 1);
});

test('post-submit routing is one-shot, cancellable, and cannot fail the rescue submission', async () => {
  const screen = await readFile(screenPath, 'utf8');
  const loader = screen.slice(
    screen.indexOf('const loadSubmittedWebRoute'),
    screen.indexOf('useEffect(() => {', screen.indexOf('const loadSubmittedWebRoute')),
  );

  assert.match(loader, /submittedRouteKeyRef\.current === routeKey/);
  assert.match(loader, /submittedRouteAbortRef\.current\?\.abort\(\)/);
  assert.match(loader, /void fetchRoadRoute\(/);
  assert.match(loader, /controller\.signal\.aborted \|\| submittedRouteKeyRef\.current !== routeKey/);
  assert.match(loader, /\.catch\(\(\) =>/);
  assert.match(loader, /status: 'unavailable'/);
  assert.doesNotMatch(loader, /throw|showNotice/);
});

test('Resident Web presents route metrics and the flood-safety disclaimer without changing Android copy', async () => {
  const screen = await readFile(screenPath, 'utf8');

  assert.match(screen, /Suggested evacuation route/);
  assert.match(screen, /Road distance/);
  assert.match(screen, /Estimated travel time/);
  assert.match(screen, /It is not verified flood-free\./);
  assert.match(screen, /Platform\.OS === 'web' \? 'Suggested evacuation route' : 'Verified driving route'/);
});

test('post-submit map updates reuse stable state and the existing preserved map runtime', async () => {
  const screen = await readFile(screenPath, 'utf8');

  assert.match(screen, /webSubmittedRoute\?\.routeCoordinates \?\? routeCoordinates/);
  assert.match(screen, /preserveState updateMessage=\{mapUpdateMessage\}/);
  assert.match(screen, /type: 'rescue-map-update'/);
  assert.match(screen, /submittedRouteAbortRef\.current\?\.abort\(\)/);
});
