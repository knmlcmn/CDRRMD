const assert = require('node:assert/strict');
const test = require('node:test');
const { buildReportPresentation } = require('../src/services/testModeReportPresentation');

test('Test Mode preserves the standard operational report presentation', () => {
  const result = buildReportPresentation({
    incidentType: 'Request Rescue',
    details: 'Selected evacuation area: Test Center.',
    testModeEnabled: true,
  });
  assert.deepEqual(result, {
    incidentType: 'Request Rescue',
    details: 'Selected evacuation area: Test Center.',
  });
});

test('normal rescue presentation remains unchanged when Test Mode is off', () => {
  const result = buildReportPresentation({
    incidentType: 'Request Rescue',
    details: 'Resident needs assistance.',
    testModeEnabled: false,
  });
  assert.deepEqual(result, {
    incidentType: 'Request Rescue',
    details: 'Resident needs assistance.',
  });
});
