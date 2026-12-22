import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const weatherSource = readFileSync(`${import.meta.dirname}/../src/screens/WeatherScreen.tsx`, 'utf8');
const rescueSource = readFileSync(`${import.meta.dirname}/../src/screens/RescueMapScreen.tsx`, 'utf8');
const assignmentsSource = readFileSync(`${import.meta.dirname}/../src/rescuer/screens/AssignmentsScreen.tsx`, 'utf8');

test('hourly weather uses a memoized virtualized list instead of eagerly mapping 168 cards', () => {
  assert.match(weatherSource, /const HourlyForecastCard = memo/);
  assert.match(weatherSource, /<FlatList/);
  assert.match(weatherSource, /initialNumToRender=\{6\}/);
  assert.match(weatherSource, /removeClippedSubviews/);
  assert.doesNotMatch(weatherSource, /hourlyRows\.map\(/);
});

test('Request Rescue preserves its embedded map WebView across tab transitions', () => {
  assert.match(rescueSource, /const isScreenFocused = useIsFocused\(\)/);
  assert.match(rescueSource, /!isMapFullscreen && mapVisualReady && mapHtml\s*\? <PlatformMap/);
  assert.doesNotMatch(rescueSource, /isScreenFocused && !isMapFullscreen && mapVisualReady/);
  assert.match(rescueSource, /isScreenFocused && mapVisualReady && mapHtml && isMapFullscreen \? <Modal/);
  assert.match(rescueSource, /preserveState updateMessage=\{mapUpdateMessage\}/);
});

test('Request Rescue uses the lightweight resident rescue summary and network-aware polling', () => {
  assert.match(rescueSource, /api\.get\('\/reports\/rescue-summary'/);
  assert.doesNotMatch(rescueSource, /api\.get\('\/reports\/mine'/);
  assert.match(rescueSource, /subscribeToNetworkAvailability/);
  assert.match(rescueSource, /if \(!isNetworkAvailable\(\)\) return/);
  assert.match(rescueSource, /requestStarted \? 4_000 : hasOpenRescueRequest \? 4_000 : 30_000/);
  assert.match(rescueSource, /autoOpenedTrackerReportIdsRef/);
});

test('rescuer routing is controlled, cancellable, and preserves a valid route while refreshing', () => {
  assert.match(assignmentsSource, /shouldRefreshRoute/);
  assert.match(assignmentsSource, /new AbortController\(\)/);
  assert.match(assignmentsSource, /controller\.signal/);
  assert.match(assignmentsSource, /current\.routeCoordinates\.length > 1/);
});

test('rescuer fullscreen mode excludes embedded and assignment-preview WebViews', () => {
  assert.match(assignmentsSource, /!mapFullscreen && areasLoaded && location \? <PlatformMap/);
  assert.match(assignmentsSource, /location && alertDestination && !mapFullscreen \? <View style=\{styles\.alertMap\}><PlatformMap/);
  assert.match(assignmentsSource, /mapFullscreen && areasLoaded && location \? <PlatformMap/);
});

test('rescue submission refreshes GPS but leaves authoritative route and capacity validation to persistence', () => {
  assert.match(rescueSource, /handleSubmitRescue[\s\S]*requireEmergencyRoutingLocation\(userLocation\)/);
  const submitSource = rescueSource.slice(rescueSource.indexOf('async function handleSubmitRescue'), rescueSource.indexOf('function showNotice'));
  assert.doesNotMatch(submitSource, /resolveRoutingBarangay\(authoritativeLocation\)/);
  assert.doesNotMatch(submitSource, /loadEvacuationAreas\(true, '', undefined, true\)/);
  assert.doesNotMatch(submitSource, /fetchRoadRoute\(authoritativeLocation/);
  assert.match(submitSource, /await api\.post\('\/reports'/);
});

test('rescuer stream rejects stale and materially degraded provider fixes before publishing', () => {
  const locationSource = readFileSync(`${import.meta.dirname}/../src/services/liveLocationQuality.ts`, 'utf8');
  assert.match(locationSource, /shouldAcceptLiveLocation/);
  assert.match(assignmentsSource, /if \(!shouldAcceptLiveLocation\(previous, nextLocation\)\) return/);
  assert.match(locationSource, /incomingAccuracy > currentAccuracy \+ 20/);
  assert.match(locationSource, /distanceMeters\(current, incoming\) > uncertaintyMeters/);
});

test('barangay incoming badge reuses the existing portal poll and the paginated jurisdiction total', () => {
  const portal = readFileSync(`${import.meta.dirname}/../../admin-web/src/barangay/BarangayPortal.tsx`, 'utf8');
  const shell = readFileSync(`${import.meta.dirname}/../../admin-web/src/barangay/components/BarangayShell.tsx`, 'utf8');
  const evacuationPage = readFileSync(`${import.meta.dirname}/../../admin-web/src/barangay/pages/EvacuationCenterPage.tsx`, 'utf8');
  const controller = readFileSync(`${import.meta.dirname}/../../backend/src/controllers/evacuationCenterController.js`, 'utf8');
  assert.match(portal, /includeArrivalSummary: 1/);
  assert.doesNotMatch(shell, /setInterval|startStaggeredPolling/);
  assert.match(shell, /badge=\{incomingArrivalCount\}/);
  assert.match(evacuationPage, /path === 'arrival'[\s\S]*current - 1/);
  assert.match(controller, /countIncomingArrivals/);
  assert.match(controller, /ea\.barangay_id =/);
  assert.match(controller, /status IN \('accepted', 'in_progress'\)/);
});

test('route preview overlaps independent work and only reuses a strict valid fix', () => {
  assert.match(rescueSource, /const areasPromise = loadEvacuationAreas\(false, '', controller\.signal, true\);[\s\S]*const locationPromise = canReuseRescuePreviewLocation\(userLocation\)/);
  assert.match(rescueSource, /Promise\.all\(\[[\s\S]*resolveRoutingBarangay\(authoritativeLocation\),[\s\S]*areasPromise/);
  assert.match(rescueSource, /Preliminary center — verifying live capacity and road access/);
});

test('notification rescue routing uses the reset one-person party size immediately', () => {
  assert.match(rescueSource, /void beginRescueRequest\(1\)/);
  assert.match(rescueSource, /const routingPartySize =/);
  assert.match(rescueSource, /resolveBestRoadPlan\(authoritativeLocation, latestAreas, reportBarangay, routingPartySize/);
});

test('Test Mode resolves an outside location through the nearest-jurisdiction preview without another request', () => {
  assert.match(rescueSource, /if \(testModeEnabled\) \{[\s\S]*api\.post\('\/reports\/routing-preview'/);
  assert.match(rescueSource, /testModeEnabled: true/);
  assert.match(rescueSource, /return assignAuthBarangayFromLocation/);
  assert.doesNotMatch(rescueSource, /authoritativeBarangay = rescueBarangay/);
});
