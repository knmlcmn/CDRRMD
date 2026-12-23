import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('portal sidebar keeps map documents mounted and data subscriptions independent', async () => {
  const root = `${import.meta.dirname}/../../admin-web/src`;
  const [adminShell, barangayShell, adminDashboard, adminMonitoring, barangayDashboard, barangayMonitoring] = await Promise.all([
    readFile(`${root}/components/AdminShell.tsx`, 'utf8'),
    readFile(`${root}/barangay/components/BarangayShell.tsx`, 'utf8'),
    readFile(`${root}/pages/DashboardPage.tsx`, 'utf8'),
    readFile(`${root}/pages/MonitoringPage.tsx`, 'utf8'),
    readFile(`${root}/barangay/pages/DashboardPage.tsx`, 'utf8'),
    readFile(`${root}/barangay/pages/MonitoringPage.tsx`, 'utf8'),
  ]);

  for (const shell of [adminShell, barangayShell]) {
    assert.match(shell, /setSidebarCollapsed/);
    assert.doesNotMatch(shell, /location\.reload|window\.location/);
  }
  for (const page of [adminDashboard, adminMonitoring, barangayDashboard, barangayMonitoring]) {
    assert.match(page, /useMemo\(/);
    assert.match(page, /buildCalambaMapHtml/);
    assert.match(page, /srcDoc=\{mapHtml\}/);
  }
});

test('Leaflet resize work is trailing-edge coalesced and cleaned up', async () => {
  const mapRuntime = await readFile(
    `${import.meta.dirname}/../../admin-web/src/utils/calambaMapHtml.ts`,
    'utf8',
  );
  assert.match(mapRuntime, /function scheduleSettledMapLayout\(\)/);
  assert.match(mapRuntime, /setTimeout\(applySettledMapLayout, 48\)/);
  assert.match(mapRuntime, /map\.on\('resize moveend', scheduleWeatherCanvasRefresh\)/);
  assert.match(mapRuntime, /mapResizeObserver\.disconnect\(\)/);
  assert.doesNotMatch(mapRuntime, /new ResizeObserver\(syncWeatherCanvasLayout\)/);
});
