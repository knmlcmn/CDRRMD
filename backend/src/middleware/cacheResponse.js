const cache = require('../services/cacheService');

function cacheResponse({ key, ttlMs, staleMs = 0 }) {
  const pendingLoads = new Map();
  return async function cachedResponse(req, res, next) {
    if (req.method !== 'GET' || req.headers.authorization && req.headers['cache-control'] === 'no-cache') {
      return next();
    }

    const cacheKey = typeof key === 'function' ? key(req) : key;
    try {
      const cached = await cache.read(cacheKey);
      if (cached) {
        res.set('X-Cache', cached.state === 'fresh' ? 'HIT' : 'STALE');
        return res.json(cached.value);
      }
    } catch {
      // A cache failure must never make the API unavailable.
    }

    const pending = pendingLoads.get(cacheKey);
    if (pending) {
      const shared = await pending;
      if (shared && shared.statusCode >= 200 && shared.statusCode < 300) {
        res.status(shared.statusCode).set('X-Cache', 'COALESCED');
        return res.json(shared.body);
      }
    }

    let settleLoad;
    const loadPromise = new Promise((resolve) => { settleLoad = resolve; });
    pendingLoads.set(cacheKey, loadPromise);
    let settled = false;
    const settle = (value) => {
      if (settled) return;
      settled = true;
      if (pendingLoads.get(cacheKey) === loadPromise) pendingLoads.delete(cacheKey);
      settleLoad(value);
    };

    const originalJson = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        cache.write(cacheKey, body, ttlMs, staleMs).catch(() => {});
      }
      res.set('X-Cache', 'MISS');
      settle({ statusCode: res.statusCode, body });
      return originalJson(body);
    };
    res.once('finish', () => settle(null));
    res.once('close', () => settle(null));
    return next();
  };
}

module.exports = cacheResponse;
