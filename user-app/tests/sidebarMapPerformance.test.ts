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

  assert.match(adminShell, /setSidebarCollapsed/);
  assert.match(barangayShell, /BarangaySidebarCollapseButton/);
  assert.match(barangayShell, /classList\.toggle\('portal-shell-collapsed', next\)/);
  assert.match(barangayShell, /classList\.toggle\('is-collapsed', next\)/);
  for (const shell of [adminShell, barangayShell]) assert.doesNotMatch(shell, /location\.reload|window\.location/);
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

test('Barangay uses an atomic grid update while Admin retains its proven transition', async () => {
  const css = await readFile(`${import.meta.dirname}/../../admin-web/src/design-system.css`, 'utf8');
  assert.match(css, /\.portal-shell-layout \{\s*transition: grid-template-columns/);
  assert.match(css, /\.barangay-desktop-scale \.portal-shell-layout \{ transition: none; \}/);
});

test('shared logout confirmation isolates portal state and guards duplicate logout', async () => {
  const root = `${import.meta.dirname}/../../admin-web/src`;
  const [dialog, adminShell, barangayShell] = await Promise.all([
    readFile(`${root}/components/LogoutConfirmationButton.tsx`, 'utf8'),
    readFile(`${root}/components/AdminShell.tsx`, 'utf8'),
    readFile(`${root}/barangay/components/BarangayShell.tsx`, 'utf8'),
  ]);
  assert.match(dialog, /Confirm Logout/);
  assert.match(dialog, /Are you sure you want to log out of your account\?/);
  assert.match(dialog, /Yes, Logout/);
  assert.match(dialog, /event\.key === 'Escape'/);
  assert.match(dialog, /if \(confirmingRef\.current\) return/);
  assert.match(dialog, /createPortal\(/);
  for (const shell of [adminShell, barangayShell]) {
    assert.equal((shell.match(/<LogoutConfirmationButton/g) || []).length, 2);
  }
});
