import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const assignments = fs.readFileSync(path.join(root, 'src/rescuer/screens/AssignmentsScreen.tsx'), 'utf8');
const service = fs.readFileSync(path.join(root, 'src/rescuer/services/rescuerService.ts'), 'utf8');
const residentStatus = fs.readFileSync(path.join(root, 'src/screens/RescueStatusScreen.tsx'), 'utf8');
const rescueRequest = fs.readFileSync(path.join(root, 'src/screens/RescueMapScreen.tsx'), 'utf8');
const trackerMapRuntime = fs.readFileSync(path.join(root, 'src/utils/calambaMapHtml.ts'), 'utf8');
const locationAccess = fs.readFileSync(path.join(root, 'src/services/locationAccess.ts'), 'utf8');
const canonicalResponderMap = fs.readFileSync(path.join(root, '../admin-web/src/utils/calambaMapHtml.ts'), 'utf8');
const backendController = fs.readFileSync(path.join(root, '../backend/src/controllers/rescuerController.js'), 'utf8');

test('web and Android submit GPS quality metadata used by arrival validation', () => {
  assert.match(service, /accuracyMeters: location\.accuracyMeters/);
  assert.match(service, /capturedAt: location\.capturedAt/);
  assert.match(service, /const observationAgeMs = Number\.isFinite\(capturedAt\)[\s\S]*Math\.max\(0, Date\.now\(\) - capturedAt\)/);
  assert.match(assignments, /updateResponderLocation\(locationToPublish\)/);
  assert.match(rescueRequest, /locationCapturedAt: authoritativeLocation\.capturedAt/);
  assert.match(rescueRequest, /locationAccuracyMeters: authoritativeLocation\.accuracyMeters/);
});

test('persisted route phase selects the evacuation center and changes the OSRM request key', () => {
  assert.match(assignments, /selected\.route_to_evacuation_at \|\| selected\.picked_up_at/);
  assert.match(assignments, /fetchRoadRoute\(location, destination/);
  assert.match(assignments, /routingToEvacuation,/);
  assert.match(canonicalResponderMap, /var navigatingToEvacuation = pickedUp \|\| routingToEvacuation/);
  assert.match(canonicalResponderMap, /payload\.routingToEvacuation = nextRoutingToEvacuation/);
  assert.match(residentStatus, /normalized\.route_to_evacuation_at \|\| normalized\.picked_up_at/);
  assert.match(residentStatus, /fetchRoadRoute\([\s\S]*responderPoint,[\s\S]*routeDestination/);
  assert.match(residentStatus, /incidentLocation: routingToEvacuation \? null : incidentLocation/);
  assert.match(canonicalResponderMap, /selectedRouteIsEvacuation[\s\S]*payload\.routingToEvacuation[\s\S]*point\.reportCode === payload\.selectedReportCode/);
  assert.match(canonicalResponderMap, /evacuationRouteBecameAvailable[\s\S]*fitEvacuationRouteOverview\(\)/);
  assert.match(trackerMapRuntime, /evacuationRouteBecameAvailable[\s\S]*fitEvacuationRouteOverview\(\)/);
  assert.match(trackerMapRuntime, /!payload\.pickedUp && !payload\.routingToEvacuation && payload\.userLocation/);
  assert.match(residentStatus, /report\.rescuer_name/);
});

test('route transition refreshes assignment state without claiming physical pickup', () => {
  assert.match(assignments, /data\.routeTransitioned/);
  assert.doesNotMatch(assignments, /data\.pickupConfirmed/);
  assert.match(assignments, /Rescue and arrival still require the existing physical confirmations/);
});

test('arrival tracking uses OS watchers without imposing polling or multi-fix waiting', () => {
  assert.match(locationAccess, /timeInterval: 5000/);
  assert.match(locationAccess, /distanceInterval: 0/);
  assert.match(locationAccess, /watchPositionAsync\([\s\S]*accuracy: Location\.Accuracy\.BestForNavigation/);
  assert.match(locationAccess, /requireEmergencyRoutingLocation[\s\S]*getCurrentPositionAsync\([\s\S]*accuracy: Location\.Accuracy\.BestForNavigation/);
  assert.match(locationAccess, /navigator\.geolocation\.watchPosition/);
  assert.match(locationAccess, /enableHighAccuracy: true/);
  assert.match(assignments, /pendingLocation = nextLocation/);
  assert.match(assignments, /previous\.accuracyMeters !== nextLocation\.accuracyMeters[\s\S]*setLocation\(nextLocation\)/);
  assert.match(assignments, /while \(active && pendingLocation\)/);
  assert.match(assignments, /if \(Platform\.OS === 'web'\) \{[\s\S]*await updateLocation\(true\);[\s\S]*watcher = await watchLiveLocation/);
  assert.match(assignments, /watcher = await watchLiveLocation\([\s\S]*true,[\s\S]*if \(active && !watcher\) await updateLocation\(false\)/);
  assert.doesNotMatch(assignments, /const initialWebFix = .*updateLocation\(true\)/);
  assert.doesNotMatch(assignments, /webTimer|serverTimer/);
  assert.match(assignments, /requestPostDispatchLocationRef\.current = \(\) => updateLocation\(false, true\)/);
  assert.match(assignments, /preserveMoreAccurateCurrent[\s\S]*currentAccuracy <= ARRIVAL_USABLE_ACCURACY_METERS[\s\S]*incomingAccuracy > ARRIVAL_USABLE_ACCURACY_METERS/);
  assert.match(assignments, /if \(Platform\.OS === 'web'\) \{[\s\S]*publishLocation\(nextLocation\)/);
  assert.doesNotMatch(assignments, /watchLiveLocation\([\s\S]*publishLocation\(nextLocation, true\)/);
  assert.match(assignments, /Native keeps the existing navigation-grade stream[\s\S]*publishLocation\(nextLocation\)/);
  assert.match(assignments, /Device fix ±/);
  assert.match(assignments, /await acknowledgeAssignment\(item\.backup_request_id\);[\s\S]*if \(Platform\.OS === 'web'\) await requestPostDispatchLocationRef\.current\?\.\(\)/);
  assert.match(assignments, /fresh, usable GPS fix/);
  assert.match(assignments, /One fresh, usable GPS fix inside the bounded pickup zone/);
  assert.doesNotMatch(assignments, /consecutiveFixCount\}\/3 GPS fixes/);
});

test('persisted transition destination is applied before the next assignment refresh', () => {
  assert.match(backendController, /routeToEvacuationAt: assignment\.route_to_evacuation_at/);
  assert.match(backendController, /evacuationLatitude: assignment\.evacuation_latitude/);
  assert.match(backendController, /evacuationLongitude: assignment\.evacuation_longitude/);
  assert.match(assignments, /\(data\.routeTransitioned \|\| data\.rerouted\) && data\.backupRequestId/);
  assert.match(assignments, /route_to_evacuation_at: data\.routeToEvacuationAt/);
  assert.match(assignments, /evacuation_latitude: Number\.isFinite\(Number\(data\.evacuationLatitude\)\)/);
  assert.match(assignments, /evacuation_longitude: Number\.isFinite\(Number\(data\.evacuationLongitude\)\)/);
});

test('resident tracker revalidates centers on a bound and routes from persisted destination coordinates', () => {
  assert.match(residentStatus, /EVACUATION_AREA_REVALIDATE_MS = 60_000/);
  assert.match(residentStatus, /evacuationAreasCheckedAtRef\.current/);
  assert.match(residentStatus, /loadEvacuationAreas\(destinationChanged\)/);
  assert.match(residentStatus, /const explicitDestination = Number\.isFinite\(normalized\.evacuation_latitude\)/);
  assert.match(residentStatus, /routingToEvacuation[\s\S]*explicitDestination \|\|/);
  assert.match(residentStatus, /name: report\?\.evacuation_area_name \|\| designatedArea\?\.name/);
  assert.match(residentStatus, /latitude: Number\(designatedLatitude\)/);
  assert.match(residentStatus, /longitude: Number\(designatedLongitude\)/);
  assert.equal((residentStatus.match(/api\.get\('\/content\/evacuation-areas'\)/g) || []).length, 1);
});

test('the original below-map records reuse the lightweight summary and existing refresh', () => {
  assert.match(rescueRequest, /api\.get\('\/reports\/rescue-summary', \{ params: \{ limit: 6 \} \}\)/);
  assert.match(rescueRequest, /item\?\.report_type == null \|\| String\(item\.report_type\)\.toLowerCase\(\) === 'rescue'/);
  assert.match(rescueRequest, /Recent Rescue Requests/);
  assert.match(rescueRequest, /recentRescueRecords\.map/);
  assert.match(rescueRequest, /void loadRecentRescueRecords\(\)/);
  assert.match(rescueRequest, /item\.responder_acknowledged_at \|\| null/);
  assert.match(rescueRequest, /requestStarted \? 4_000 : hasOpenRescueRequest \? 4_000 : 30_000/);
});

test('an assigned active rescue automatically opens the original live tracker once', () => {
  assert.match(rescueRequest, /record\.status === 'Accepted' \|\| record\.status === 'In Progress'/);
  assert.match(rescueRequest, /record\.assigned_team \|\| record\.rescuer_name \|\| record\.responder_acknowledged_at/);
  assert.match(rescueRequest, /autoOpenedTrackerReportIdsRef\.current\.add\(assignedActiveRescue\.id\)/);
  assert.match(rescueRequest, /navigation\.navigate\('Rescue Status', \{ reportId: assignedActiveRescue\.id \}\)/);
});

test('resident tracker map runtime reaches its update listener and route renderer', () => {
  assert.match(trackerMapRuntime, /payload\.residentFriendlyLabels \? 'People currently there: '/);
  assert.doesNotMatch(trackerMapRuntime, /\(residentFriendlyLabels \? 'People currently there:'/);
  assert.match(trackerMapRuntime, /data\.type === 'rescue-map-update'/);
  assert.match(trackerMapRuntime, /renderRescueRoute\(false\)/);
});
