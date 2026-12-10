import { readCappedResponseText } from './common/http.js';
import { MAX_INSIDER_FILINGS } from '../../src/layers/insider/records.js';

/**
 * Form 4 insider-transactions proxy.
 *
 * sec.gov answers the Render host with HTTP 403 ("undeclared automated
 * tool"), so the proxy reads the same public filings through Tracefour's
 * keyless JSON API. Tracefour parses EDGAR into one row per reported
 * transaction and links every row back to the original filing. Its
 * compilation is CC BY 4.0: the insider window carries the credit and link.
 *
 * Route: GET /api/insider
 * Upstream: https://tracefour.com/v1/filings
 */

export const INSIDER_ROUTE = '/api/insider';
export const INSIDER_TIMEOUT_MS = 15_000;
export const INSIDER_MAX_BYTES = 8 * 1024 * 1024;
export const INSIDER_CACHE_MS = 5 * 60 * 1000;
/** Rows per read; also the layer's hard ceiling. */
export const INSIDER_COUNT = MAX_INSIDER_FILINGS;
/** Tracefour accepts 1–500 rows in one response. */
export const INSIDER_MAX_COUNT = 500;
export const TRACEFOUR_FILINGS_URL = 'https://tracefour.com/v1/filings';
export const DEFAULT_INSIDER_USER_AGENT =
  'GEV-IIN/0.3 (+https://github.com/Neo690/GEV-IIN)';

/** SEC filing dates are New York dates, not UTC dates. */
const FILING_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function buildInsiderUrl({ count = INSIDER_COUNT } = {}) {
  const url = new URL(TRACEFOUR_FILINGS_URL);
  url.searchParams.set('direction', 'all');
  url.searchParams.set(
    'limit',
    String(Math.min(Math.max(count, 1), INSIDER_MAX_COUNT)),
  );
  return url.toString();
}

export function insiderFailure(errorCode, { generatedAt = Date.now() } = {}) {
  return { ok: false, rows: [], error: errorCode, generatedAt };
}

function asText(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text || null;
}

/**
 * Map one Tracefour transaction into the row shape the layer validates.
 * The SEC link is kept as `filingUrl`; the issuer CIK is read from its path.
 * @param {unknown} raw
 * @returns {object|null}
 */
export function mapTracefourRow(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = asText(raw.filingId);
  const company = asText(raw.issuerName);
  const insider = asText(raw.ownerName);
  if (!id || !company || !insider) return null;
  const filedMs = Date.parse(raw.filedAt);
  const filedAt = Number.isFinite(filedMs) ? filedMs : null;
  const filingUrl = asText(raw.rawFilingUrl) || asText(raw.url);
  const filedDay =
    (filedAt ? FILING_DAY.format(new Date(filedAt)) : null) ||
    asText(raw.transactionDate) ||
    asText(raw.periodOfReport);
  return {
    id,
    formType: asText(raw.formType) === '4/A' ? '4/A' : '4',
    company,
    insider,
    issuerCik: filingUrl?.match(/\/data\/(\d+)\//)?.[1] ?? null,
    insiderCik: asText(raw.cik),
    filedAt,
    filedDay,
    filingUrl,
  };
}

/**
 * Validate and map a Tracefour response. Null means the document is not the
 * expected envelope, or carried rows but none usable.
 * @param {unknown} payload
 * @returns {{rows: object[], updatedAt: number|null}|null}
 */
export function parseTracefourPayload(payload) {
  const data = Array.isArray(payload) ? payload : payload?.data;
  if (!Array.isArray(data)) return null;
  const rows = data
    .map(mapTracefourRow)
    .filter(Boolean)
    .sort(
      (a, b) => (b.filedAt ?? 0) - (a.filedAt ?? 0) || a.id.localeCompare(b.id),
    )
    .slice(0, MAX_INSIDER_FILINGS);
  if (!rows.length && data.length) return null;
  const fetchedAt = Date.parse(payload?.meta?.fetchedAt);
  const latest = rows.reduce(
    (newest, row) => Math.max(newest, row.filedAt ?? 0),
    0,
  );
  return {
    rows,
    updatedAt: Number.isFinite(fetchedAt) ? fetchedAt : latest || null,
  };
}

export function createInsiderHandler({
  fetchImpl = (...args) => globalThis.fetch(...args),
  userAgent = process.env.INSIDER_USER_AGENT || DEFAULT_INSIDER_USER_AGENT,
  timeoutMs = INSIDER_TIMEOUT_MS,
  maxBytes = INSIDER_MAX_BYTES,
  cacheMs = INSIDER_CACHE_MS,
  count = INSIDER_COUNT,
  logger = console,
  now = Date.now,
} = {}) {
  const cache = { payload: null, bestBefore: 0, promise: null };

  const readUpstream = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const upstream = await fetchImpl(buildInsiderUrl({ count }), {
        signal: controller.signal,
        headers: {
          'user-agent': userAgent,
          accept: 'application/json',
        },
      });
      if (!upstream.ok) return insiderFailure(`upstream ${upstream.status}`);
      const { tooLarge, text } = await readCappedResponseText(
        upstream,
        maxBytes,
      );
      if (tooLarge) return insiderFailure('body-too-large');
      let payload;
      try {
        payload = JSON.parse(text);
      } catch {
        return insiderFailure('unparseable');
      }
      const parsed = parseTracefourPayload(payload);
      if (!parsed) return insiderFailure('unparseable');
      return {
        ok: true,
        rows: parsed.rows,
        updatedAt: parsed.updatedAt,
        error: null,
        generatedAt: now(),
      };
    } catch (error) {
      logger.warn?.(
        `[insider] upstream read failed: ${error?.name ?? 'Error'}`,
      );
      return insiderFailure('upstream');
    } finally {
      clearTimeout(timer);
    }
  };

  const cached = async () => {
    const at = now();
    if (cache.payload && cache.bestBefore > at) return cache.payload;
    if (cache.promise) return cache.promise;
    cache.promise = (async () => {
      const payload = await readUpstream();
      if (payload.ok) {
        cache.payload = payload;
        cache.bestBefore = now() + cacheMs;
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
        payload = await cached();
      } catch {
        payload = insiderFailure('upstream');
      }
      response.statusCode = payload.ok ? 200 : 503;
      response.setHeader('content-type', 'application/json');
      response.setHeader('cache-control', 'no-store');
      if (request.method === 'GET') response.end(JSON.stringify(payload));
      else response.end();
    },
  };
}

export function insiderProxy({ logger = console } = {}) {
  const { handle } = createInsiderHandler({ logger });
  const mount = (server) => {
    server.middlewares.use(INSIDER_ROUTE, (request, response, next) => {
      if (request.url !== '/' && request.url !== '') return next();
      void handle(request, response);
    });
  };
  return {
    name: 'insider-proxy',
    configureServer: mount,
    configurePreviewServer: mount,
  };
}
