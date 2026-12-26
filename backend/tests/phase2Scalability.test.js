const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const backendRoot = path.resolve(__dirname, '..');
const {
  findAvailableEvacuationAreaCandidates,
  findPreferredOrAvailableEvacuationAreaCandidates,
  revalidateEvacuationAreaCandidates,
} = require('../src/services/evacuationRoutingService');
const cacheResponse = require('../src/middleware/cacheResponse');

function osrmResponse() {
  return {
    ok: true,
    async json() {
      return {
        code: 'Ok',
        sources: [{ distance: 2 }],
        destinations: [{ distance: 2 }],
        distances: [[900]],
        durations: [[180]],
      };
    },
  };
}

test('OSRM completes before the authoritative capacity transaction lock starts', async (context) => {
  const originalFetch = global.fetch;
  context.after(() => { global.fetch = originalFetch; });
  let fetchFinishedAt = 0;
  let lockStartedAt = 0;
  global.fetch = async () => {
    await new Promise((resolve) => setTimeout(resolve, 15));
    fetchFinishedAt = performance.now();
    return osrmResponse();
  };
  const planningClient = {
    async query() {
      return { rows: [{ id: 7, name: 'Center', barangay: 'Palingon', latitude: 14.2, longitude: 121.1, capacity: 20, total_evacuees: 3 }] };
    },
  };
  const candidates = await findAvailableEvacuationAreaCandidates(planningClient, 14.21, 121.11, {
    barangayName: 'Palingon', allowOtherBarangays: true,
  });
  const transactionClient = {
    async query(sql) {
      if (/pg_advisory_xact_lock/.test(sql)) {
        lockStartedAt = performance.now();
        return { rows: [] };
      }
      return { rows: [candidates[0]] };
    },
  };
  const selected = await revalidateEvacuationAreaCandidates(transactionClient, candidates, {
    barangayName: 'Palingon', allowOtherBarangays: true,
  });
  assert.equal(selected.id, 7);
  assert.ok(fetchFinishedAt > 0 && lockStartedAt >= fetchFinishedAt);
});

test('a reachable preferred center remains valid when there are no fallback candidates', async (context) => {
  const originalFetch = global.fetch;
  context.after(() => { global.fetch = originalFetch; });
  global.fetch = async () => osrmResponse();
  const area = { id: 4, name: 'Preferred', barangay: 'Palingon', latitude: 14.2, longitude: 121.1, capacity: 20, total_evacuees: 2 };
  const client = { async query() { return { rows: [area] }; } };
  const candidates = await findAvailableEvacuationAreaCandidates(client, 14.21, 121.11, {
    preferredAreaId: 4, barangayName: 'Palingon', allowOtherBarangays: true,
  });
  assert.deepEqual(candidates.map(({ id }) => id), [4]);
});

test('preferred-center fast path avoids loading and routing every fallback center', async (context) => {
  const originalFetch = global.fetch;
  context.after(() => { global.fetch = originalFetch; });
  let routedDestinationCount = 0;
  global.fetch = async (url) => {
    routedDestinationCount = String(url).split(';').length - 1;
    return osrmResponse();
  };
  const preferred = { id: 4, name: 'Preferred', barangay: 'Palingon', latitude: 14.2, longitude: 121.1, capacity: 20, total_evacuees: 2 };
  let queries = 0;
  const client = { async query() { queries += 1; return { rows: [preferred] }; } };
  const candidates = await findPreferredOrAvailableEvacuationAreaCandidates(client, 14.21, 121.11, {
    preferredAreaId: 4, barangayName: 'Palingon', allowOtherBarangays: true,
  });
  assert.deepEqual(candidates.map(({ id }) => id), [4]);
  assert.equal(queries, 1);
  assert.equal(routedDestinationCount, 1);
});

test('cache middleware coalesces simultaneous misses into one controller load', async () => {
  const middleware = cacheResponse({ key: `phase2-test-${Date.now()}`, ttlMs: 1000 });
  let loads = 0;
  function response() {
    const emitter = new EventEmitter();
    emitter.statusCode = 200;
    emitter.headers = {};
    emitter.set = (name, value) => { emitter.headers[name] = value; return emitter; };
    emitter.status = (value) => { emitter.statusCode = value; return emitter; };
    emitter.json = (body) => { emitter.body = body; emitter.emit('finish'); return body; };
    return emitter;
  }
  const req = { method: 'GET', headers: {} };
  const first = response();
  const second = response();
  const controller = async (_req, res) => {
    loads += 1;
    await new Promise((resolve) => setTimeout(resolve, 15));
    return res.json({ value: 1 });
  };
  await Promise.all([
    middleware(req, first, () => controller(req, first)),
    middleware(req, second, () => controller(req, second)),
  ]);
  assert.equal(loads, 1);
  assert.deepEqual(second.body, { value: 1 });
  assert.equal(second.headers['X-Cache'], 'COALESCED');
});

test('Phase 2 recurring payloads, pagination, indexes, and compatibility paths are present', () => {
  const reports = fs.readFileSync(path.join(backendRoot, 'src/controllers/reportController.js'), 'utf8');
  const evacuation = fs.readFileSync(path.join(backendRoot, 'src/controllers/evacuationCenterController.js'), 'utf8');
  const migrations = fs.readFileSync(path.join(backendRoot, 'src/config/schemaMigrations.js'), 'utf8');
  const mine = reports.slice(reports.indexOf('async function getMyReports'), reports.indexOf('async function getReports'));
  assert.doesNotMatch(mine, /r\.image_base64,/);
  assert.match(mine, /AS has_image/);
  assert.match(reports, /const paginated = req\.query\?\.page !== undefined/);
  assert.match(reports, /paginated \? \{/);
  assert.match(evacuation, /if \(view\)/);
  assert.match(evacuation, /return res\.json\(\{\s*center,\s*items:/s);
  assert.match(evacuation, /incoming: rows\.filter/);
  assert.match(migrations, /version: 14/);
  assert.match(migrations, /incident_reports_resolved_barangay_created_idx/);
  assert.match(migrations, /backup_requests_rescuer_active_assignment_idx/);
});
