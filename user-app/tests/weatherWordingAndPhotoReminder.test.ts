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

test('Resident Web and Android align rescue actions above the photo reminder', () => {
  const actionRow = rescueScreen.indexOf('st.bottomActionRow');
  const uploadStart = rescueScreen.indexOf('<View style={st.uploadButtonContainer}', actionRow);
  const uploadEnd = rescueScreen.indexOf('</View>', uploadStart);
  const submitStart = rescueScreen.indexOf('st.submitButtonContainer', uploadEnd);
  const actionRowEnd = rescueScreen.indexOf('</View>', submitStart);
  const reminderRow = rescueScreen.indexOf('<View style={st.photoReminderRow}>', actionRowEnd);
  const reminder = rescueScreen.indexOf('Add a photo of the situation before sending your request.');
  const notes = rescueScreen.indexOf('style={st.notesInput}');

  assert.ok(actionRow >= 0 && uploadStart > actionRow, 'photo action should be in the action row');
  assert.ok(submitStart > uploadEnd && submitStart < actionRowEnd, 'submit action should share the action row');
  assert.ok(reminderRow > actionRowEnd, 'photo reminder row should follow the action row');
  assert.ok(reminder > reminderRow, 'reminder should be directly below the photo action');
  assert.ok(reminder < notes, 'reminder should appear before the later request fields');
  assert.equal(rescueScreen.match(/Add a photo of the situation before sending your request\./g)?.length, 1);
  assert.match(rescueScreen, /bottomActionRow:\s*\{[^\n]+alignItems:\s*'stretch'/);
  assert.match(rescueScreen, /uploadBtn:\s*\{[\s\S]*?minHeight:\s*44/);
  assert.match(rescueScreen, /submitBtn:\s*\{[\s\S]*?minHeight:\s*44/);
});
