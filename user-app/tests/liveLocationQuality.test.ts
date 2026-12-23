import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldAcceptLiveLocation } from '../src/services/liveLocationQuality.ts';

const current = { latitude: 14.211, longitude: 121.165, accuracyMeters: 8, capturedAt: 100_000 };

test('keeps a fresh accurate fix when a nearby network fallback is materially worse', () => {
  assert.equal(shouldAcceptLiveLocation(current, {
    latitude: 14.2111,
    longitude: 121.1651,
    accuracyMeters: 80,
    capturedAt: 105_000,
  }, 105_000), false);
});

test('accepts improved accuracy and genuine movement outside reported uncertainty', () => {
  assert.equal(shouldAcceptLiveLocation(current, { ...current, accuracyMeters: 4, capturedAt: 105_000 }, 105_000), true);
  assert.equal(shouldAcceptLiveLocation(current, { ...current, accuracyMeters: 4 }, 105_000), true);
  assert.equal(shouldAcceptLiveLocation(current, {
    latitude: 14.213,
    longitude: 121.165,
    accuracyMeters: 80,
    capturedAt: 105_000,
  }, 105_000), true);
});

test('does not fake freshness and releases the quality hold when the prior fix ages out', () => {
  assert.equal(shouldAcceptLiveLocation(current, { ...current, capturedAt: 99_999 }, 105_000), false);
  assert.equal(shouldAcceptLiveLocation(current, {
    ...current,
    accuracyMeters: 80,
    capturedAt: 125_000,
  }, 125_000), true);
});
