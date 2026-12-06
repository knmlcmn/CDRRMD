import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('Android rescue updates reveal, draw, and clear the route in the persistent map', async () => {
  const screen = await readFile(resolve(root, 'src/screens/RescueMapScreen.tsx'), 'utf8');
  const runtime = screen.slice(
    screen.indexOf('function renderRescueData'),
    screen.indexOf('var lastRescueUpdatePayload'),
  );
  const update = screen.slice(
    screen.indexOf('const mapUpdateMessage'),
    screen.indexOf('function applyProofImage'),
  );

  assert.match(update, /routeVisible: requestStarted/);
  assert.doesNotMatch(update, /Platform\.OS === 'web'[^\n]*routeVisible/);
  assert.match(screen, /function refreshLayerControlItem\(key\)/);
  assert.match(screen, /item\.classList\.toggle\('layer-icon-on', active\)/);
  assert.match(runtime, /routeLayer\.clearLayers\(\)/);
  assert.match(runtime, /if \(routePoints\.length > 1\)/);
  assert.match(runtime, /L\.polyline\([\s\S]*\.addTo\(routeLayer\)/);
  assert.match(runtime, /setLayerVisible\(routeLayer, Boolean\(visibility\.route\)\)/);
  assert.match(screen, /preserveState updateMessage=\{mapUpdateMessage\}/);
  assert.match(screen, /setRequestStarted\(false\)[\s\S]*setRouteCoordinates\(\[\]\)/);
});

test('Android resident rescue copy matches the approved resident-friendly wording', async () => {
  const screen = await readFile(resolve(root, 'src/screens/RescueMapScreen.tsx'), 'utf8');

  assert.match(screen, /residentFriendlyLabels: true/);
  assert.match(screen, /<Text style=\{st\.uploadBtnText\}>Add Photo<\/Text>/);
  assert.match(screen, /<Text style=\{st\.photoReminder\}>Add a photo of the situation before sending your request\.<\/Text>/);
  assert.match(screen, />People currently there:<\/Text>/);
  assert.match(screen, />Travel distance to center:<\/Text>/);
  assert.match(screen, />Estimated travel time to center:<\/Text>/);
  assert.doesNotMatch(screen, /Image proof is required before submitting\./);
});

test('mandatory Android photo validation and native picker remain intact', async () => {
  const screen = await readFile(resolve(root, 'src/screens/RescueMapScreen.tsx'), 'utf8');

  assert.match(screen, /ImagePicker\.launchCameraAsync/);
  assert.match(screen, /!proofImageUri \|\| !proofImageBase64/);
  assert.match(screen, /disabled=\{\(!isAlertVerifiedRequest && \(!proofImageUri \|\| !proofImageBase64\)\)/);
});
