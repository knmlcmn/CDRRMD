const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const dbPath = require.resolve('../src/config/db');
const controllerPath = require.resolve('../src/controllers/reportController');
const presencePath = require.resolve('../src/services/rescuerPresenceService');

function responseRecorder() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return body;
    },
  };
}

function loadController(query) {
  delete require.cache[controllerPath];
  delete require.cache[presencePath];
  require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: { query },
  };
  return require(controllerPath);
}

test.after(() => {
  delete require.cache[controllerPath];
  delete require.cache[presencePath];
  delete require.cache[dbPath];
});

test('authenticated resident receives one lightweight owned rescue summary', async () => {
  const calls = [];
  const row = {
    id: 41,
    report_code: 'RPT-2026-000041',
    status: 'accepted',
    latitude: '14.21',
    longitude: '121.16',
    dispatch_type: 'barangay_responder',
    rescuer_name: 'Ready Responder',
  };
  const controller = loadController(async (sql, params) => {
    calls.push({ sql, params });
    return { rows: [row] };
  });
  const res = responseRecorder();

  await controller.getRescueSummary({
    user: { userId: 7, role: 'user' },
    query: { reportId: '41' },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, [row]);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].params, [41, 7, 1]);
  assert.match(calls[0].sql, /r\.reported_by = \$2/);
  assert.match(calls[0].sql, /r\.report_type = 'rescue'/);
  assert.match(calls[0].sql, /r\.report_type,/);
  assert.match(calls[0].sql, /responder\.location_updated_at >= NOW\(\) - INTERVAL '45 seconds'/);
  assert.match(calls[0].sql, /route_to_evacuation_at IS NOT NULL OR br\.picked_up_at IS NOT NULL/);
  assert.match(calls[0].sql, /candidate_responder\.location_updated_at >= NOW\(\) - INTERVAL '45 seconds'/);
  assert.ok(calls[0].sql.indexOf('route_to_evacuation_at IS NOT NULL') < calls[0].sql.indexOf("CASE WHEN br.dispatch_type = 'cddrmd_backup'"));
  assert.doesNotMatch(calls[0].sql, /image_base64/);
});

test('lightweight list mode restores the existing below-map rescue records', async () => {
  const calls = [];
  const rows = [
    { id: 42, report_code: 'RPT-2026-000042', status: 'accepted' },
    { id: 41, report_code: 'RPT-2026-000041', status: 'pending' },
  ];
  const controller = loadController(async (sql, params) => {
    calls.push({ sql, params });
    return { rows };
  });
  const res = responseRecorder();

  await controller.getRescueSummary({
    user: { userId: 7, role: 'user' },
    query: { limit: '6' },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, rows);
  assert.deepEqual(calls[0].params, [null, 7, 6]);
  assert.match(calls[0].sql, /\(\$1::bigint IS NULL OR r\.id = \$1\)/);
  assert.match(calls[0].sql, /ORDER BY r\.created_at DESC, r\.id DESC/);
  assert.match(calls[0].sql, /r\.report_type,/);
  assert.doesNotMatch(calls[0].sql, /image_base64/);
});

test('endpoint does not disclose another resident report', async () => {
  const controller = loadController(async () => ({ rows: [] }));
  const res = responseRecorder();
  await controller.getRescueSummary({
    user: { userId: 8, role: 'user' },
    query: { reportId: '41' },
  }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, []);
});

test('endpoint rejects non-residents and invalid report identifiers without querying', async () => {
  let queryCount = 0;
  const controller = loadController(async () => {
    queryCount += 1;
    return { rows: [] };
  });

  const staffResponse = responseRecorder();
  await controller.getRescueSummary({
    user: { userId: 1, role: 'admin' },
    query: { reportId: '41' },
  }, staffResponse);
  assert.equal(staffResponse.statusCode, 403);

  const invalidResponse = responseRecorder();
  await controller.getRescueSummary({
    user: { userId: 7, role: 'user' },
    query: { reportId: 'not-an-id' },
  }, invalidResponse);
  assert.equal(invalidResponse.statusCode, 400);
  assert.equal(queryCount, 0);
});

test('route remains authenticated and precedes the parameter route', () => {
  const fs = require('node:fs');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/routes/reportRoutes.js'), 'utf8');
  const summaryRoute = source.indexOf("router.get('/rescue-summary', auth, getRescueSummary)");
  const parameterRoute = source.indexOf("router.get('/:id/image'");
  assert.ok(summaryRoute >= 0);
  assert.ok(parameterRoute > summaryRoute);
});
