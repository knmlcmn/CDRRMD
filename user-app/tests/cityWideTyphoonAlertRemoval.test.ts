import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const adminMap = readFileSync(`${import.meta.dirname}/../../admin-web/src/utils/calambaMapHtml.ts`, 'utf8');
const residentMap = readFileSync(`${import.meta.dirname}/../src/utils/calambaMapHtml.ts`, 'utf8');
const floodRiskController = readFileSync(`${import.meta.dirname}/../../backend/src/controllers/floodRiskController.js`, 'utf8');
const officialAnnouncements = readFileSync(`${import.meta.dirname}/../../admin-web/src/pages/PostUpdatesPage.tsx`, 'utf8');
const residentFloodAlert = readFileSync(`${import.meta.dirname}/../src/components/ResidentFloodAlert.tsx`, 'utf8');

test('derived city-wide typhoon alert payload and GIS trigger are removed from every map runtime', () => {
  for (const source of [adminMap, residentMap, floodRiskController]) {
    assert.doesNotMatch(source, /cityWideTyphoonAlert|CITY-WIDE TYPHOON ALERT|city-alert-banner|renderCityAlert|clearCityAlert/);
  }
  assert.doesNotMatch(floodRiskController, /full city-wide typhoon path|city-wide preparedness/i);
});

test('weather overlays, flood mapping, IoT alerts, and official announcements remain available', () => {
  for (const mapSource of [adminMap, residentMap]) {
    assert.match(mapSource, /rainImpactUrl/);
    assert.match(mapSource, /weatherImpactByBarangay/);
    assert.match(mapSource, /floodHazard/);
  }
  assert.match(floodRiskController, /typhoonForecast/);
  assert.match(floodRiskController, /barangayOverlay/);
  assert.match(residentFloodAlert, /hardware-sensors/);
  assert.match(officialAnnouncements, /option value="typhoon"/);
});
