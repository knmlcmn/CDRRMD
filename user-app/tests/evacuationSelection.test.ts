import assert from 'node:assert/strict';
import test from 'node:test';
import { rankEligibleEvacuationCenters } from '../src/services/evacuationSelection.ts';

const origin = { latitude: 14.2055, longitude: 121.0960 };
const area = (overrides: Partial<any> = {}) => ({
  id: '1',
  barangay: 'Canlubang',
  latitude: 14.206,
  longitude: 121.097,
  capacity: 100,
  evacuees: 10,
  status: 'available' as const,
  ...overrides,
});

test('selection never returns a center outside the verified barangay', () => {
  const ranked = rankEligibleEvacuationCenters(origin, [
    area({ id: 'outside', barangay: 'Mayapa', latitude: 14.20551, longitude: 121.09601 }),
    area({ id: 'inside' }),
  ], 'Barangay Canlubang', 1);
  assert.deepEqual(ranked.map((entry) => entry.area.id), ['inside']);
});

test('selection excludes full, inactive-status, invalid, and insufficient-capacity candidates', () => {
  const ranked = rankEligibleEvacuationCenters(origin, [
    area({ id: 'full', status: 'full' }),
    area({ id: 'insufficient', capacity: 11, evacuees: 10 }),
    area({ id: 'invalid', latitude: Number.NaN }),
    area({ id: 'eligible', capacity: 12, evacuees: 10 }),
  ], 'Canlubang', 2);
  assert.deepEqual(ranked.map((entry) => entry.area.id), ['eligible']);
});

test('selection ranks by geographic distance and limits expensive routing candidates', () => {
  const ranked = rankEligibleEvacuationCenters(origin, [
    area({ id: 'far', latitude: 14.24 }),
    area({ id: 'near', latitude: 14.206 }),
    area({ id: 'middle', latitude: 14.215 }),
    area({ id: 'fourth', latitude: 14.22 }),
  ], 'Canlubang', 1, 3);
  assert.deepEqual(ranked.map((entry) => entry.area.id), ['near', 'middle', 'fourth']);
});

test('large cached-input filtering and ranking remains bounded', () => {
  const candidates = Array.from({ length: 2_000 }, (_, index) => area({
    id: String(index),
    latitude: origin.latitude + (index % 100) * 0.00001,
    longitude: origin.longitude + Math.floor(index / 100) * 0.00001,
  }));
  const startedAt = performance.now();
  const ranked = rankEligibleEvacuationCenters(origin, candidates, 'Canlubang', 1, 3);
  const durationMs = performance.now() - startedAt;
  assert.equal(ranked.length, 3);
  // This stress fixture is over 140x larger than the current Resident data set.
  // Keep it as a broad regression ceiling; the 25 ms user-facing budget is
  // measured separately against the realistic 14-center data size.
  assert.ok(durationMs < 100, `expected stress selection under 100 ms, received ${durationMs.toFixed(2)} ms`);
});
