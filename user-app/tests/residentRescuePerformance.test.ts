import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canReuseRescuePreviewLocation,
  canReuseWebRescueLocation,
  loadRescueValidationConcurrently,
  loadRescueSubmissionPreflightConcurrently,
  RESIDENT_RESCUE_PERFORMANCE_TARGETS_MS,
  WEB_RESCUE_FIX_MAX_ACCURACY_METERS,
  WEB_RESCUE_FIX_MAX_AGE_MS,
} from '../src/services/residentRescuePerformance.ts';
import { rankEligibleEvacuationCenters } from '../src/services/evacuationSelection.ts';

test('Resident Web reuses only a recent accurate emergency location', () => {
  const now = 100_000;
  assert.equal(canReuseWebRescueLocation({
    latitude: 14.2,
    longitude: 121.1,
    accuracyMeters: WEB_RESCUE_FIX_MAX_ACCURACY_METERS,
    capturedAt: now - WEB_RESCUE_FIX_MAX_AGE_MS,
  }, now), true);
  assert.equal(canReuseWebRescueLocation({
    latitude: 14.2,
    longitude: 121.1,
    accuracyMeters: WEB_RESCUE_FIX_MAX_ACCURACY_METERS + 1,
    capturedAt: now,
  }, now), false);
  assert.equal(canReuseWebRescueLocation({
    latitude: 14.2,
    longitude: 121.1,
    accuracyMeters: 10,
    capturedAt: now - WEB_RESCUE_FIX_MAX_AGE_MS - 1,
  }, now), false);
});

test('Android preview uses the same strict recency and accuracy boundary', () => {
  const now = 200_000;
  assert.equal(canReuseRescuePreviewLocation({
    latitude: 14.2,
    longitude: 121.1,
    accuracyMeters: 35,
    capturedAt: now - 5_000,
  }, now), true);
  assert.equal(canReuseRescuePreviewLocation({
    latitude: 14.2,
    longitude: 121.1,
    accuracyMeters: 101,
    capturedAt: now,
  }, now), false);
});

test('barangay and authoritative center validation start together', async () => {
  const started: string[] = [];
  let releaseBarangay!: () => void;
  let releaseAreas!: () => void;
  const barangay = new Promise<string>((resolve) => { releaseBarangay = () => resolve('Canlubang'); });
  const areas = new Promise<string[]>((resolve) => { releaseAreas = () => resolve(['center']); });

  const result = loadRescueValidationConcurrently(
    () => { started.push('barangay'); return barangay; },
    () => { started.push('areas'); return areas; },
  );
  assert.deepEqual(started, ['barangay', 'areas']);
  releaseBarangay();
  releaseAreas();
  assert.deepEqual(await result, ['Canlubang', ['center']]);
});

test('submission barangay, capacity, OSRM, and session checks start together', async () => {
  const started: string[] = [];
  const pending = <T>(name: string, value: T) => () => {
    started.push(name);
    return Promise.resolve(value);
  };
  const result = await loadRescueSubmissionPreflightConcurrently(
    pending('barangay', 'Canlubang'),
    pending('capacity', ['center']),
    pending('osrm', { distanceKm: 2 }),
    pending('session', { token: 'token' }),
  );
  assert.deepEqual(started, ['barangay', 'capacity', 'osrm', 'session']);
  assert.deepEqual(result, ['Canlubang', ['center'], { distanceKm: 2 }, { token: 'token' }]);
});

test('interactive maps isolate gestures while parent scrolling remains conditional', async () => {
  const { readFile } = await import('node:fs/promises');
  const [platformMap, requestScreen, statusScreen, assignments, residentMap, responderMap] = await Promise.all([
    readFile(`${import.meta.dirname}/../src/components/PlatformMap.tsx`, 'utf8'),
    readFile(`${import.meta.dirname}/../src/screens/RescueMapScreen.tsx`, 'utf8'),
    readFile(`${import.meta.dirname}/../src/screens/RescueStatusScreen.tsx`, 'utf8'),
    readFile(`${import.meta.dirname}/../src/rescuer/screens/AssignmentsScreen.tsx`, 'utf8'),
    readFile(`${import.meta.dirname}/../src/utils/calambaMapHtml.ts`, 'utf8'),
    readFile(`${import.meta.dirname}/../../admin-web/src/utils/calambaMapHtml.ts`, 'utf8'),
  ]);
  assert.match(platformMap, /touchAction: 'none'/);
  assert.match(platformMap, /onTouchStart=.*onGestureActiveChange/);
  assert.match(requestScreen, /scrollEnabled=\{!mapGestureActive\}/);
  assert.match(statusScreen, /scrollEnabled=\{!mapGestureActive\}/);
  assert.match(assignments, /scrollEnabled=\{!mapGestureActive\}/);
  assert.match(residentMap, /touch-action: none/);
  assert.match(responderMap, /touch-action: none/);
});

test('route pipeline keeps web-only feedback and map-render measurements', async () => {
  const { readFile } = await import('node:fs/promises');
  const screen = await readFile(`${import.meta.dirname}/../src/screens/RescueMapScreen.tsx`, 'utf8');
  assert.match(screen, /button-to-visual-feedback/);
  assert.match(screen, /rescue-map-rendered/);
  assert.match(screen, /map-route-render/);
  assert.match(screen, /preserveState updateMessage=\{mapUpdateMessage\}/);
  assert.match(screen, /const handleMapMessage = useCallback/);
  assert.match(screen, /evacuationAreas: true,[\s\S]*userMarker: true,[\s\S]*route: true/);
  assert.match(screen, /layerVisibilityRef\.current = \{ \.\.\.layerVisibilityRef\.current, route: false \}/);
});

test('Resident Web uses realistic local-response budgets without a fixed network latency target', () => {
  assert.deepEqual(RESIDENT_RESCUE_PERFORMANCE_TARGETS_MS, {
    visualFeedback: 50,
    localCenterSelection: 25,
    routeMapPaint: 50,
  });
  assert.equal('network' in RESIDENT_RESCUE_PERFORMANCE_TARGETS_MS, false);
  assert.equal('total' in RESIDENT_RESCUE_PERFORMANCE_TARGETS_MS, false);
});

test('local evacuation center ranking remains comfortably inside its budget', () => {
  const areas = Array.from({ length: 14 }, (_, index) => ({
    id: String(index),
    barangay: 'Parian',
    latitude: 14.21 + index * 0.0001,
    longitude: 121.16 + index * 0.0001,
    capacity: 100,
    evacuees: 20,
    status: 'available' as const,
  }));
  const startedAt = performance.now();
  for (let run = 0; run < 1_000; run += 1) {
    rankEligibleEvacuationCenters({ latitude: 14.21, longitude: 121.16 }, areas, 'Parian', 4);
  }
  const averageMs = (performance.now() - startedAt) / 1_000;
  assert.ok(averageMs < RESIDENT_RESCUE_PERFORMANCE_TARGETS_MS.localCenterSelection, `average ${averageMs.toFixed(3)} ms`);
});

test('Resident Web language distinguishes rescue arrival from travel to the center', async () => {
  const { readFile } = await import('node:fs/promises');
  const [requestScreen, statusScreen, alert, locationModal, sharedMap, floodReport] = await Promise.all([
    readFile(`${import.meta.dirname}/../src/screens/RescueMapScreen.tsx`, 'utf8'),
    readFile(`${import.meta.dirname}/../src/screens/RescueStatusScreen.tsx`, 'utf8'),
    readFile(`${import.meta.dirname}/../src/components/ResidentFloodAlert.tsx`, 'utf8'),
    readFile(`${import.meta.dirname}/../src/components/RequiredLocationModal.tsx`, 'utf8'),
    readFile(`${import.meta.dirname}/../src/utils/calambaMapHtml.ts`, 'utf8'),
    readFile(`${import.meta.dirname}/../src/screens/ReportFloodScreen.tsx`, 'utf8'),
  ]);

  assert.match(requestScreen, /Route to Evacuation Center/);
  assert.match(requestScreen, /Request Rescue/);
  assert.match(requestScreen, /Estimated travel time to center/);
  assert.match(statusScreen, /Estimated rescue team arrival/);
  assert.match(statusScreen, /Estimated travel time to evacuation center/);
  assert.match(statusScreen, /Traveling to the evacuation center/);
  assert.match(alert, /REQUEST RESCUE/);
  assert.match(alert, /I Understand/);
  assert.match(locationModal, /correct local emergency information/);
  assert.match(sharedMap, /residentFriendlyLabels = false/);
  assert.match(statusScreen, /Platform\.OS === 'web'/);
  assert.match(floodReport, /Send Flood Report/);
  assert.match(floodReport, /Report number/);
});
