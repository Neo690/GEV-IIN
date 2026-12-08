import { inflateRawSync } from 'node:zlib';
import {
  GDELT_WINDOW_FILES,
  GdeltFeedError,
  collectGdeltSnapshot,
} from '../../src/layers/gdelt/feed.js';
import { MAX_GDELT_EVENTS } from '../../src/layers/gdelt/records.js';
import {
  MAX_ZIP_UNCOMPRESSED_BYTES,
  readSingleZipEntry,
} from '../../src/layers/gdelt/zip.js';

/**
 * GDELT 2.0 event proxy.
 *
 * GDELT publishes a headerless 61-column event table every 15 minutes as a
 * ZIP. The browser cannot read those archives directly without downloading and
 * inflating several megabytes, and the standalone shell has no Node process,
 * so this route owns the upstream reads, the ZIP inflation and a short cache.
 * The payload is already normalized and deduplicated; the layer only validates
 * and draws it.
 *
 * A fresh read that fails while a previous snapshot is still cached answers
 * 200 with `stale: true` and the failure code, so the globe keeps its last good
 * events instead of blanking. With no cache the route answers 503.
 *
 * Route: GET /api/gdelt
 */

export const GDELT_ROUTE = '/api/gdelt';
export const GDELT_TIMEOUT_MS = 20_000;
export const GDELT_CACHE_MS = 5 * 60_000;

/** Inflate one GDELT archive to CSV text using Node's zlib. */
export function extractSingleZipText(input) {
  const bytes =
    input instanceof Uint8Array
      ? input
      : input instanceof ArrayBuffer
        ? new Uint8Array(input)
        : new Uint8Array(input);
  const entry = readSingleZipEntry(bytes);
  if (entry.uncompressedSize > MAX_ZIP_UNCOMPRESSED_BYTES)
    throw new Error('ZIP entry too large');
  let raw;
  if (entry.method === 0) {
    if (entry.compressed.byteLength > MAX_ZIP_UNCOMPRESSED_BYTES)
      throw new Error('ZIP entry too large');
    raw = entry.compressed;
  } else if (entry.method === 8) {
    raw = inflateRawSync(entry.compressed, {
      maxOutputLength: MAX_ZIP_UNCOMPRESSED_BYTES,
    });
  } else {
    throw new Error(`Unsupported ZIP compression method ${entry.method}`);
  }
  if (raw.byteLength > MAX_ZIP_UNCOMPRESSED_BYTES)
    throw new Error('ZIP entry too large');
  if (entry.uncompressedSize && raw.byteLength !== entry.uncompressedSize)
    throw new Error('ZIP entry size mismatch');
  return new TextDecoder().decode(raw);
}

/** A manual read asks the proxy to skip its five-minute snapshot cache. */
export function wantsFreshGdeltRead(url) {
  const query = String(url ?? '').split('?')[1] ?? '';
  return new URLSearchParams(query).get('refresh') === '1';
}

/** Connect mounts the route with its prefix stripped; both forms are ours. */
export function isGdeltRoute(url) {
  const pathname = String(url ?? '').split('?')[0];
  return pathname === '' || pathname === '/' || pathname === GDELT_ROUTE;
}

function gdeltFailure(errorCode, { generatedAt = Date.now() } = {}) {
  return { ok: false, provider: null, error: errorCode, generatedAt };
}

export function createGdeltHandler({
  fetchImpl = (...args) => globalThis.fetch(...args),
  timeoutMs = GDELT_TIMEOUT_MS,
  cacheMs = GDELT_CACHE_MS,
  windowFiles = GDELT_WINDOW_FILES,
  maxEvents = MAX_GDELT_EVENTS,
  logger = console,
  now = Date.now,
} = {}) {
  const cache = { payload: null, bestBefore: 0, promise: null };

  const readUpstream = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const snapshot = await collectGdeltSnapshot({
        fetchImpl,
        unzip: extractSingleZipText,
        now,
        windowFiles,
        maxEvents,
        signal: controller.signal,
      });
      return {
        ok: true,
        provider: 'gdelt',
        error: null,
        ...snapshot,
      };
    } catch (error) {
      const code = String(error?.code ?? '');
      logger.warn?.(`[gdelt] upstream read failed: ${code || 'Error'}`);
      if (code === 'RESPONSE_TOO_LARGE')
        return gdeltFailure('too_large', { generatedAt: now() });
      if (code === 'unparseable' || code === 'unparseable_export')
        return gdeltFailure('unparseable', { generatedAt: now() });
      return gdeltFailure('upstream', { generatedAt: now() });
    } finally {
      clearTimeout(timer);
    }
  };

  const cached = async ({ force = false } = {}) => {
    const at = now();
    if (!force && cache.payload && cache.bestBefore > at) return cache.payload;
    if (cache.promise) return cache.promise;
    cache.promise = (async () => {
      const payload = await readUpstream();
      if (payload.ok) {
        cache.payload = payload;
        cache.bestBefore = now() + cacheMs;
        return payload;
      }
      // Keep the last good snapshot on screen through an upstream outage.
      // Its generatedAt stays the time the rows were produced, not the time
      // the refresh failed.
      if (cache.payload) {
        return {
          ...cache.payload,
          stale: true,
          error: payload.error,
        };
      }
      return payload;
    })();
    try {
      return await cache.promise;
    } finally {
      cache.promise = null;
    }
  };

  return {
    async handle(request, response) {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        response.statusCode = 405;
        response.setHeader('Allow', 'GET, HEAD');
        response.end();
        return;
      }
      let payload;
      try {
        payload = await cached({ force: wantsFreshGdeltRead(request.url) });
      } catch (error) {
        logger.warn?.(`[gdelt] request failed: ${error?.message || 'Error'}`);
        payload = gdeltFailure('upstream', { generatedAt: now() });
      }
      response.statusCode = payload.ok ? 200 : 503;
      response.setHeader('content-type', 'application/json');
      response.setHeader('cache-control', 'no-store');
      if (request.method === 'GET') response.end(JSON.stringify(payload));
      else response.end();
    },
  };
}

export function gdeltProxy({ logger = console } = {}) {
  const { handle } = createGdeltHandler({ logger });
  const mount = (server) => {
    server.middlewares.use(GDELT_ROUTE, (request, response, next) => {
      if (!isGdeltRoute(request.url)) return next();
      void handle(request, response);
    });
  };
  return {
    name: 'gdelt-proxy',
    configureServer: mount,
    configurePreviewServer: mount,
  };
}
