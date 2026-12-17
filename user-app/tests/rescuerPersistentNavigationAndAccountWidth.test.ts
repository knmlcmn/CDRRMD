import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('rescuer APK keeps the complete bottom navigation mounted outside changing content', async () => {
  const portal = await readFile(`${import.meta.dirname}/../src/rescuer/RescuerPortal.tsx`, 'utf8');
  assert.match(portal, /mobileLabel: 'Incidents'/);
  assert.match(portal, /mobileLabel: 'History'/);
  assert.match(portal, /mobileLabel: 'Flood'/);
  assert.match(portal, /mobileLabel: 'Account'/);
  assert.match(portal, /<View style=\{styles\.content\}>\{content\}<\/View>[\s\S]*<View style=\{styles\.tabBar\}>/);
  assert.match(portal, /tabBar: \{ width: '100%', minHeight: 72, flexShrink: 0/);
  assert.doesNotMatch(portal, /tabBar: \{ position: 'absolute'/);
  assert.match(portal, /iconWrap: \{[^\n]+backgroundColor: rescuerTheme\.colors\.navy900/);
  assert.doesNotMatch(portal, /iconWrap: \{[^\n]+overflow: 'hidden'/);
  assert.match(portal, /style=\{styles\.tabIcon\}/);
  assert.match(portal, /tabIcon: \{ opacity: 1 \}/);
});

test('rescuer desktop account rows and header expand across the available width', async () => {
  const account = await readFile(`${import.meta.dirname}/../src/rescuer/screens/AccountScreen.tsx`, 'utf8');
  assert.match(account, /contentContainerStyle=\{styles\.tableScrollContent\}/);
  assert.match(account, /tableScrollContent: \{ flexGrow: 1 \}/);
  assert.match(account, /table: \{ minWidth: 1040, flexGrow: 1 \}/);
  assert.match(account, /cell: \{ minWidth: 125, flexBasis: 125, flexGrow: 1/);
  assert.match(account, /emailCell: \{ minWidth: 165, flexBasis: 165, flexGrow: 1\.32 \}/);
});
