import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('Resident Web uses resident-friendly rescue and evacuation wording', async () => {
  const [requestScreen, statusScreen, alert, locationModal, floodReport, sharedMap] = await Promise.all([
    readFile(resolve(root, 'src/screens/RescueMapScreen.tsx'), 'utf8'),
    readFile(resolve(root, 'src/screens/RescueStatusScreen.tsx'), 'utf8'),
    readFile(resolve(root, 'src/components/ResidentFloodAlert.tsx'), 'utf8'),
    readFile(resolve(root, 'src/components/RequiredLocationModal.tsx'), 'utf8'),
    readFile(resolve(root, 'src/screens/ReportFloodScreen.tsx'), 'utf8'),
    readFile(resolve(root, 'src/utils/calambaMapHtml.ts'), 'utf8'),
  ]);

  assert.match(requestScreen, /Route to Evacuation Center/);
  assert.match(requestScreen, /People who need help/);
  assert.match(requestScreen, /Estimated travel time to center/);
  assert.match(statusScreen, /Estimated rescue team arrival/);
  assert.match(statusScreen, /Estimated travel time to evacuation center/);
  assert.match(statusScreen, /Traveling to the evacuation center/);
  assert.match(alert, /REQUEST RESCUE/);
  assert.match(alert, /I Understand/);
  assert.match(locationModal, /correct local emergency information/);
  assert.match(floodReport, /Send Flood Report/);
  assert.match(floodReport, /Report number/);
  assert.match(sharedMap, /residentFriendlyLabels = false/);
});

test('resident-friendly shared map labels stay web opt-in', async () => {
  const [statusScreen, sharedMap] = await Promise.all([
    readFile(resolve(root, 'src/screens/RescueStatusScreen.tsx'), 'utf8'),
    readFile(resolve(root, 'src/utils/calambaMapHtml.ts'), 'utf8'),
  ]);

  assert.match(statusScreen, /Platform\.OS === 'web'/);
  assert.match(sharedMap, /residentFriendlyLabels = false/);
  assert.match(sharedMap, /payload\.residentFriendlyLabels/);
  assert.match(sharedMap, /Route to Evacuation Center/);
  assert.match(sharedMap, /Rescue Team Route/);
});
