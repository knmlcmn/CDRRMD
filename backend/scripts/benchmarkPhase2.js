const { performance } = require('node:perf_hooks');

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function byteLength(value) {
  return Buffer.byteLength(JSON.stringify(value));
}

function percentile(values, fraction) {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)] || 0;
}

function serializationLatency(payload, iterations = 30) {
  const samples = [];
  for (let index = 0; index < iterations; index += 1) {
    const started = performance.now();
    JSON.parse(JSON.stringify(payload));
    samples.push(performance.now() - started);
  }
  return { medianMs: percentile(samples, 0.5), p95Ms: percentile(samples, 0.95) };
}

function createSemaphore(max) {
  let active = 0;
  let peak = 0;
  let connectionMilliseconds = 0;
  const queue = [];
  async function acquire() {
    if (active >= max) await new Promise((resolve) => queue.push(resolve));
    active += 1;
    peak = Math.max(peak, active);
    const acquiredAt = performance.now();
    return () => {
      connectionMilliseconds += performance.now() - acquiredAt;
      active -= 1;
      queue.shift()?.();
    };
  }
  return { acquire, stats: () => ({ peakConnections: peak, connectionMilliseconds }) };
}

async function transactionModel(routeOutsideTransaction) {
  const semaphore = createSemaphore(2);
  const lockDurations = [];
  const started = performance.now();
  await Promise.all(Array.from({ length: 20 }, async () => {
    if (routeOutsideTransaction) await wait(40);
    const release = await semaphore.acquire();
    const lockStarted = performance.now();
    if (!routeOutsideTransaction) await wait(40);
    await wait(2);
    lockDurations.push(performance.now() - lockStarted);
    release();
  }));
  return {
    elapsedMs: performance.now() - started,
    lockP95Ms: percentile(lockDurations, 0.95),
    ...semaphore.stats(),
  };
}

async function main() {
  const proof = `data:image/jpeg;base64,${'A'.repeat(64 * 1024)}`;
  const rows = Array.from({ length: 200 }, (_, id) => ({
    id, report_code: `RPT-${id}`, status: 'accepted', location: `Location ${id}`,
    image_base64: proof,
  }));
  const lightweightRows = rows.map(({ image_base64: _image, ...row }) => ({ ...row, has_image: true }));
  const historyRows = Array.from({ length: 1000 }, (_, id) => ({
    id, report_code: `RPT-${id}`, status: 'resolved', location: `Location ${id}`,
    reporter_name: `Resident ${id}`, created_at: new Date(1_700_000_000_000 + id * 1000).toISOString(),
  }));
  const beforeTransactions = await transactionModel(false);
  const afterTransactions = await transactionModel(true);
  const beforePollingPerMinute = 60 / 3 * 2;
  const afterPollingPerMinute = 60 / 3 + 60 / 15;
  const result = {
    environment: 'isolated deterministic benchmark; no production traffic or records',
    recurringReportPayload: {
      beforeBytes: byteLength(rows),
      afterBytes: byteLength(lightweightRows),
      reductionPercent: 100 * (1 - byteLength(lightweightRows) / byteLength(rows)),
    },
    incidentHistory: {
      beforeRows: historyRows.length,
      afterRows: 50,
      beforeBytes: byteLength(historyRows),
      afterBytes: byteLength({ items: historyRows.slice(0, 50), page: 1, pageSize: 50, total: 1000, totalPages: 20 }),
      beforeSerialization: serializationLatency(historyRows),
      afterSerialization: serializationLatency(historyRows.slice(0, 50)),
    },
    evacuationPolling: {
      beforeRequestsPerMinute: beforePollingPerMinute,
      afterRequestsPerMinute: afterPollingPerMinute,
      reductionPercent: 100 * (1 - afterPollingPerMinute / beforePollingPerMinute),
      criticalCaseRefreshSeconds: 3,
    },
    sharedBackupPolling: {
      beforeRequestsPerMinute: 24,
      afterRequestsPerMinute: 12,
      reductionPercent: 50,
      criticalRefreshSeconds: 5,
    },
    capacityTransaction: { before: beforeTransactions, after: afterTransactions },
  };
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
