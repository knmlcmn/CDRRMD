import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

function localPath(relativePath: string) {
  return decodeURIComponent(new URL(relativePath, import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1');
}

const appSource = readFileSync(localPath('../App.tsx'), 'utf8');
const rescueSource = readFileSync(localPath('../src/screens/RescueMapScreen.tsx'), 'utf8');
const reportPresentationSource = readFileSync(
  localPath('../../backend/src/services/testModeReportPresentation.js'),
  'utf8',
);

test('Test Mode bypasses geography only and preserves genuine location acquisition', () => {
  assert.match(appSource, /activateSession\(ensured\.session, undefined, storedTestMode\)/);
  assert.match(appSource, /const result = await requireLiveLocation\(true\);[\s\S]*if \(serviceAreaBypassEnabled\)/);
  assert.match(appSource, /if \(!testModeEnabled\) await assignLocationToSession\(result\.location\)/);
  assert.doesNotMatch(appSource, /session\.user\.role !== 'user' \|\| testModeEnabled/);
  assert.match(rescueSource, /latitude:\s*authoritativeLocation\.latitude/);
  assert.match(rescueSource, /longitude:\s*authoritativeLocation\.longitude/);
  assert.doesNotMatch(rescueSource, /14\.2128|121\.1671/);
  assert.doesNotMatch(reportPresentationSource, /\[TEST MODE\]|Synthetic workflow test/);
});
