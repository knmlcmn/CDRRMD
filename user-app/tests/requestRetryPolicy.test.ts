import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldTryAlternateApiHost } from '../src/services/requestRetryPolicy.ts';

test('configured production API is never retried immediately against the same host', () => {
  assert.equal(shouldTryAlternateApiHost({
    configuredApiBase: true,
    candidateCount: 1,
    alreadyRetried: false,
  }), false);
});

test('development discovery may try one genuinely different candidate host', () => {
  assert.equal(shouldTryAlternateApiHost({
    configuredApiBase: false,
    candidateCount: 3,
    alreadyRetried: false,
  }), true);
  assert.equal(shouldTryAlternateApiHost({
    configuredApiBase: false,
    candidateCount: 3,
    alreadyRetried: true,
  }), false);
});
