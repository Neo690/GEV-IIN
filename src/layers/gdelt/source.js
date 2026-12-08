import { normalizeGdeltSnapshot } from './records.js';

const DEFAULT_URL = '/api/gdelt';

/**
 * Same-origin acquisition source for GDELT 2.0 events.
 *
 * The server proxy owns the upstream archive reads, timeouts and cache. A
 * payload that does not name the GDELT provider is malformed, never a second
 * provider's snapshot. A manual refresh asks the proxy to skip its cache.
 * @param {object} [options]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {string} [options.url]
 */
export function createGdeltSource({
  fetchImpl = (...args) => globalThis.fetch(...args),
  url,
} = {}) {
  let endpoint = url;
  if (!endpoint) {
    try {
      endpoint = import.meta.env?.VITE_GDELT_URL;
    } catch {
      endpoint = null;
    }
  }
  const resolved = endpoint || DEFAULT_URL;
  return {
    async getSnapshot({ signal, force = false } = {}) {
      signal?.throwIfAborted();
      const requestUrl = force
        ? `${resolved}${resolved.includes('?') ? '&' : '?'}refresh=1`
        : resolved;
      const response = await fetchImpl(requestUrl, {
        signal,
        headers: { accept: 'application/json' },
      });
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok) {
        const code =
          typeof payload?.error === 'string' && payload.error
            ? payload.error
            : `http_${response.status}`;
        throw Object.assign(new Error(`GDELT ${code}`), { code });
      }
      if (payload?.provider !== 'gdelt')
        throw Object.assign(new Error('Malformed GDELT response'), {
          code: 'unparseable',
        });
      const normalized = normalizeGdeltSnapshot(payload);
      if (!normalized)
        throw Object.assign(new Error('Malformed GDELT response'), {
          code: 'unparseable',
        });
      signal?.throwIfAborted();
      return {
        rows: normalized.rows,
        generatedAt: Number.isFinite(payload.generatedAt)
          ? payload.generatedAt
          : Date.now(),
        windowStart: Number.isFinite(payload.windowStart)
          ? payload.windowStart
          : null,
        windowEnd: Number.isFinite(payload.windowEnd)
          ? payload.windowEnd
          : null,
        truncated: payload.truncated === true || normalized.truncated,
        missingFiles: Number.isFinite(payload.missingFiles)
          ? payload.missingFiles
          : 0,
        totalRows: Number.isFinite(payload.totalRows) ? payload.totalRows : 0,
        dropped: Number.isFinite(payload.dropped) ? payload.dropped : 0,
        stale: payload.stale === true,
        error:
          typeof payload.error === 'string' && payload.error
            ? payload.error
            : null,
        uniqueRows: Number.isFinite(payload.uniqueRows)
          ? payload.uniqueRows
          : normalized.uniqueRows,
      };
    },
  };
}
