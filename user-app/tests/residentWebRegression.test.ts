import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { getResponsiveMode, RESPONSIVE_BREAKPOINTS } from '../src/utils/responsivePolicy.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('responsive policy keeps mobile, tablet, and desktop breakpoints distinct', () => {
  assert.deepEqual(RESPONSIVE_BREAKPOINTS, { tablet: 768, desktop: 1024 });
  assert.equal(getResponsiveMode(390), 'mobile');
  assert.equal(getResponsiveMode(768), 'tablet');
  assert.equal(getResponsiveMode(1023), 'tablet');
  assert.equal(getResponsiveMode(1024), 'desktop');
  assert.equal(getResponsiveMode(1440), 'desktop');
});

test('resident desktop uses its top navigation and desktop scene spacing', async () => {
  const app = await readFile(resolve(root, 'App.tsx'), 'utf8');
  assert.match(app, /if \(isWebDesktop\)/);
  assert.match(app, /styles\.desktopNavShell/);
  assert.match(app, /sceneStyle: isWebDesktop \? styles\.desktopScene : undefined/);
  assert.match(app, /desktopScene: \{ paddingTop: 72 \}/);
  assert.doesNotMatch(app, /state\.routes\[state\.index\]\?\.name === 'Rescue Status'\) return null/);
  assert.doesNotMatch(app, /tabBarStyle: \{ display: 'none' \}/);
  assert.match(app, /state\.routes\.filter\(\(route\) => route\.name !== 'Rescue Status'\)/);
});

test('resident route updates automatically reveal and clear the route layer', async () => {
  const screen = await readFile(resolve(root, 'src/screens/RescueMapScreen.tsx'), 'utf8');
  const runtime = screen.slice(
    screen.indexOf('function renderRescueData'),
    screen.indexOf('var lastRescueUpdatePayload'),
  );
  const update = screen.slice(
    screen.indexOf('const mapUpdateMessage'),
    screen.indexOf('function applyProofImage'),
  );

  assert.match(runtime, /typeof nextData\.routeVisible === 'boolean'/);
  assert.match(runtime, /setLayerVisible\(routeLayer, visibility\.route\)/);
  assert.match(runtime, /refreshLayerControlItem\('route'\)/);
  assert.match(screen, /function refreshLayerControlItem\(key\)/);
  assert.match(runtime, /routePoints[\s\S]*\.addTo\(routeLayer\)/);
  assert.match(update, /routeVisible: requestStarted/);
  assert.match(screen, /setRequestStarted\(false\)[\s\S]*setRouteCoordinates\(\[\]\)/);
});

test('resident rescue details retain distance, ETA, cancellation, alerts, and photo reminder', async () => {
  const [screen, app] = await Promise.all([
    readFile(resolve(root, 'src/screens/RescueMapScreen.tsx'), 'utf8'),
    readFile(resolve(root, 'App.tsx'), 'utf8'),
  ]);
  assert.match(screen, /Travel distance to center:/);
  assert.match(screen, /Estimated travel time to center:/);
  assert.match(screen, /Cancel Rescue Request/);
  assert.match(screen, /Add a photo of the situation before sending your request\./);
  assert.match(screen, /void beginRescueRequest\(1\)/);
  assert.match(app, /onSendRescue=\{handleFloodAlertRescue\}/);
});
