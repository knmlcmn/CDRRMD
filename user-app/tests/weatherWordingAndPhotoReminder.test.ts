import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

function localPath(relativePath: string) {
  return decodeURIComponent(new URL(relativePath, import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1');
}

const weatherScreen = readFileSync(localPath('../src/screens/WeatherScreen.tsx'), 'utf8');
const weatherArtwork = readFileSync(localPath('../src/components/WeatherMetricArtwork.tsx'), 'utf8');
const rescueScreen = readFileSync(localPath('../src/screens/RescueMapScreen.tsx'), 'utf8');
const residentMap = readFileSync(localPath('../src/utils/calambaMapHtml.ts'), 'utf8');
const adminMap = readFileSync(localPath('../../admin-web/src/utils/calambaMapHtml.ts'), 'utf8');

test('Open-Meteo UI presents model output as estimates and directs users to PAGASA', () => {
  assert.match(weatherScreen, /Current Weather Estimate/);
  assert.match(weatherScreen, /Open-Meteo estimates may change\. Check PAGASA for official weather advisories and warnings\./);
  assert.match(weatherScreen, /Wind estimate/);
  assert.match(weatherScreen, /Rain estimate/);
  assert.doesNotMatch(weatherArtwork, /conditions are expected/i);

  for (const mapSource of [rescueScreen, residentMap, adminMap]) {
    assert.match(mapSource, /Open-Meteo estimate\. Check PAGASA for official advisories and warnings\./);
  }

  assert.match(residentMap, /Rain Forecast Estimate/);
  assert.doesNotMatch(residentMap, /(?:textContent|innerHTML)[^\n]*LIVE (?:WEATHER|RAIN|WIND|THUNDER)/i);
});

test('Resident Web keeps the photo reminder with the Add Photo action', () => {
  const uploadStart = rescueScreen.indexOf('<View style={[st.uploadButtonContainer');
  const reminder = rescueScreen.indexOf('Add a photo of the situation before sending your request.');
  const uploadEnd = rescueScreen.indexOf('</View>', uploadStart);
  const notes = rescueScreen.indexOf('style={st.notesInput}');

  assert.ok(uploadStart >= 0, 'photo action container should exist');
  assert.ok(reminder > uploadStart && reminder < uploadEnd, 'reminder should be inside the photo action container');
  assert.ok(reminder < notes, 'reminder should appear before the later request fields');
  assert.equal(rescueScreen.match(/Add a photo of the situation before sending your request\./g)?.length, 1);
});
