import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const screenPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../src/screens/RescueMapScreen.tsx',
);

test('Resident Web selects a capacity-eligible center before awaiting its road route', async () => {
  const screen = await readFile(screenPath, 'utf8');
  const selection = screen.slice(
    screen.indexOf('const beginRescueRequest'),
    screen.indexOf('useEffect(() => () =>', screen.indexOf('const beginRescueRequest')),
  );

  assert.ok(selection.indexOf('setSelectedAreaId(preliminaryArea.id)')
    < selection.indexOf('await resolveBestRoadPlan('));
  assert.match(selection, /if \(Platform\.OS === 'web'\)/);
  assert.match(selection, /eligibleCandidates\.map\(\(candidate\) => candidate\.area\)/);
  assert.equal((selection.match(/resolveBestRoadPlan\(/g) || []).length, 1);
});

test('suggested route, road distance, and ETA render before proof and submit controls', async () => {
  const screen = await readFile(screenPath, 'utf8');

  const routeCard = screen.indexOf('{webPreSubmissionRoute ? (');
  const proofButton = screen.indexOf('Send Proof');
  const submitButton = screen.indexOf('void handleSubmitRescue()');
  assert.ok(routeCard > 0 && routeCard < proofButton && routeCard < submitButton);
  assert.match(screen, /Suggested evacuation route/);
  assert.match(screen, /Road distance/);
  assert.match(screen, /Estimated travel time/);
  assert.match(screen, /routeDistanceKm\.toFixed\(2\)/);
  assert.match(screen, /routeEtaText \|\| '-'/);
});

test('Web route loading is non-blocking, cancellable, and has an inline fallback', async () => {
  const screen = await readFile(screenPath, 'utf8');
  const submitPolicy = screen.slice(
    screen.indexOf("const webPreSubmissionRoute"),
    screen.indexOf('return (', screen.indexOf("const webPreSubmissionRoute")),
  );
  const submit = screen.slice(
    screen.indexOf('async function handleSubmitRescue'),
    screen.indexOf('function statusLabel'),
  );

  assert.match(submitPolicy, /Platform\.OS !== 'web'[\s\S]*routeSource !== 'osrm' \|\| routingRecommendation/);
  assert.match(submit, /recommendationLifecycle\.cancel\(\)/);
  assert.match(screen, /You can still provide proof and submit the rescue request\./);
  assert.doesNotMatch(submit, /loadSubmittedWebRoute/);
  assert.doesNotMatch(screen, /submittedEvacuationRoute|SubmittedEvacuationRoute/);
});

test('normal, Moderate or High alert, and Test Mode requests share the same route lifecycle', async () => {
  const screen = await readFile(screenPath, 'utf8');

  assert.match(screen, /previewRescueRouting\([\s\S]*testModeEnabled/);
  assert.match(screen, /setFloodAlertNotificationId\(floodAlertRescueRequest\.notificationId\)/);
  assert.match(screen, /void beginRescueRequest\(1\)/);
  assert.match(screen, /floodAlertNotificationId: hasVerifiedAlertProof \? floodAlertNotificationId : null/);
});

test('post-submit route loading is removed and the preserved map receives pre-submit updates', async () => {
  const screen = await readFile(screenPath, 'utf8');
  const submit = screen.slice(
    screen.indexOf('async function handleSubmitRescue'),
    screen.indexOf('function statusLabel'),
  );

  assert.doesNotMatch(submit, /fetchRoadRoute|loadSubmittedWebRoute/);
  assert.match(screen, /preserveState updateMessage=\{mapUpdateMessage\}/);
  assert.match(screen, /type: 'rescue-map-update'/);
  assert.match(screen, /routeCoordinates/);
});

test('Resident Web automatically displays and clears the existing route layer', async () => {
  const screen = await readFile(screenPath, 'utf8');
  const mapUpdate = screen.slice(
    screen.indexOf('const mapUpdateMessage'),
    screen.indexOf('function applyProofImage'),
  );
  const mapRuntime = screen.slice(
    screen.indexOf('function renderRescueData'),
    screen.indexOf('var lastRescueUpdatePayload'),
  );

  assert.match(mapUpdate, /Platform\.OS === 'web' \? \{ routeVisible: requestStarted \} : \{\}/);
  assert.match(mapRuntime, /typeof nextData\.routeVisible === 'boolean'/);
  assert.match(mapRuntime, /setLayerVisible\(routeLayer, visibility\.route\)/);
  assert.match(mapRuntime, /refreshLayerControlItem\('route'\)/);
  assert.match(mapRuntime, /data\.routeCoordinates[\s\S]*\.addTo\(routeLayer\)/);
  assert.match(screen, /setRequestStarted\(false\)[\s\S]*setRouteCoordinates\(\[\]\)/);
});
