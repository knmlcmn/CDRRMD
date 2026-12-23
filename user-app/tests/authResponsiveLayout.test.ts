import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { getAuthLayout } from '../src/utils/authLayout.ts';

const phoneSizes = [
  [320, 568],
  [360, 640],
  [375, 667],
  [390, 844],
] as const;

test('small and short phone auth layouts reserve most of the viewport for credentials', () => {
  for (const [width, height] of phoneSizes) {
    const layout = getAuthLayout(width, height);
    assert.equal(layout.wide, false);
    assert.equal(layout.compactMobile, true);
    assert.ok(layout.mobileSceneHeight <= height * 0.36, `${width}x${height} scene=${layout.mobileSceneHeight}`);
  }
});

test('tablet remains stacked and landscape desktop keeps the approved split scene', () => {
  const tablet = getAuthLayout(768, 1024);
  assert.equal(tablet.wide, false);
  assert.equal(tablet.compactMobile, false);
  assert.ok(tablet.mobileSceneHeight < 420);
  assert.equal(getAuthLayout(1440, 900).wide, true);
});

test('shared auth screens use the official logo, safe areas, scrolling, and keyboard controls', async () => {
  const root = `${import.meta.dirname}/../src`;
  const [shell, login, register] = await Promise.all([
    readFile(`${root}/components/AuthShell.tsx`, 'utf8'),
    readFile(`${root}/screens/LoginScreen.tsx`, 'utf8'),
    readFile(`${root}/screens/RegisterScreen.tsx`, 'utf8'),
  ]);
  assert.match(shell, /cdrrmd-logo-transparent\.png/);
  assert.doesNotMatch(shell, /calamba-official-seal\.webp/);
  assert.match(shell, /calamba-city-hall-login\.webp/);
  assert.match(shell, /SafeAreaView/);
  for (const screen of [login, register]) {
    assert.match(screen, /KeyboardAvoidingView/);
    assert.match(screen, /contentInsetAdjustmentBehavior="automatic"/);
    assert.match(screen, /keyboardShouldPersistTaps="handled"/);
  }
  assert.match(login, /Forgot password\?/);
  assert.match(login, /Create Account/);
  assert.match(register, /Create Account/);
});
