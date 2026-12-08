/**
 * Collect one GDELT 2.0 event snapshot.
 *
 * GDELT publishes `lastupdate.txt`, which names the newest 15-minute export.
 * Earlier files live at predictable URLs. The layer reads the newest five
 * files (about one hour), validates each archive, then merges and deduplicates
 * the rows by `GlobalEventID`. A missing older file is counted in
 * `missingFiles`; the newest file failing is a real upstream failure.
 *
 * The collector is browser-safe: the Node proxy supplies `node:zlib` as the
 * unzip function, while the standalone shell supplies the shared
 * `DecompressionStream` reader. Fetching and parsing stay identical on both
 * sides, so a fixture or a live read exercises the same normalization.
 *
 * @module layers/gdelt/feed
 */
import {
  readResponseBytesCapped,
  readResponseTextCapped,
} from '../../sources/httpBody.js';
import {
  MAX_GDELT_EVENTS,
  normalizeGdeltExportRows,
  parseGdeltExportCsv,
  parseGdeltTimestamp,
} from './records.js';

export const GDELT_LASTUPDATE_URL =
  'https://data.gdeltproject.org/gdeltv2/lastupdate.txt';
export const GDELT_EXPORT_BASE = 'https://data.gdeltproject.org/gdeltv2/';
export const GDELT_FILE_INTERVAL_MS = 15 * 60_000;
/** Five files cover the latest hour of 15-minute publications. */
export const GDELT_WINDOW_FILES = 5;
export const GDELT_MAX_ZIP_BYTES = 2 * 1024 * 1024;
export const GDELT_MAX_LASTUPDATE_BYTES = 64 * 1024;
export const GDELT_FETCH_CONCURRENCY = 5;

/** A collector failure with a stable code the proxy can expose. */
export class GdeltFeedError extends Error {
  constructor(code, message = code) {
    super(message);
    this.name = 'GdeltFeedError';
    this.code = code;
  }
}

/** Build the HTTPS URL for one 15-minute export timestamp. */
export function gdeltExportUrl(timestamp) {
  if (typeof timestamp !== 'string' || !/^\d{14}$/.test(timestamp))
    throw new TypeError('GDELT export timestamp must be 14 digits');
  return `${GDELT_EXPORT_BASE}${timestamp}.export.CSV.zip`;
}

/**
 * Parse `lastupdate.txt` and return the newest export timestamp.
 * The file lists export, mentions and GKG archives; only the export line is
 * the event feed this layer consumes.
 * @param {unknown} text
 * @returns {{timestamp: string, url: string}|null}
 */
export function parseGdeltLastUpdate(text) {
  if (typeof text !== 'string') return null;
  for (const line of text.split(/\r?\n/)) {
    const match = /(\d{14})\.export\.CSV\.zip/.exec(line);
    if (!match) continue;
    if (parseGdeltTimestamp(match[1]) == null) continue;
    return { timestamp: match[1], url: gdeltExportUrl(match[1]) };
  }
  return null;
}

/** Shift a 14-digit GDELT timestamp by a millisecond delta, in UTC. */
export function shiftGdeltTimestamp(timestamp, deltaMs) {
  const ms = parseGdeltTimestamp(timestamp);
  if (ms == null) return null;
  return new Date(ms + deltaMs)
    .toISOString()
    .replace(/[-:T]/g, '')
    .slice(0, 14);
}

/** Newest-first 15-minute timestamps for one window. */
export function timestampsForWindow(
  latestTimestamp,
  windowFiles = GDELT_WINDOW_FILES,
) {
  const count = Math.max(1, Math.min(96, Math.floor(Number(windowFiles) || 1)));
  const timestamps = [];
  for (let index = 0; index < count; index += 1) {
    const timestamp = shiftGdeltTimestamp(
      latestTimestamp,
      -index * GDELT_FILE_INTERVAL_MS,
    );
    if (timestamp) timestamps.push(timestamp);
  }
  return timestamps;
}

async function mapLimit(items, limit, mapper) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from(
    { length: Math.min(Math.max(1, limit), items.length) },
    async () => {
      for (;;) {
        const index = next;
        next += 1;
        if (index >= items.length) return;
        results[index] = await mapper(items[index], index);
      }
    },
  );
  await Promise.all(workers);
  return results;
}

async function cancelBody(response) {
  try {
    await response.body?.cancel();
  } catch {
    // The body may already be consumed; cancellation is best effort.
  }
}

/**
 * Read and merge the newest GDELT 2.0 export files.
 *
 * @param {object} [options]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {(bytes: Uint8Array) => string|Promise<string>} options.unzip
 * @param {() => number} [options.now]
 * @param {number} [options.windowFiles]
 * @param {number} [options.maxEvents]
 * @param {number} [options.maxZipBytes]
 * @param {string} [options.lastUpdateUrl]
 * @param {AbortSignal} [options.signal]
 * @returns {Promise<object>} snapshot rows plus provenance metadata.
 */
export async function collectGdeltSnapshot({
  fetchImpl = (...args) => globalThis.fetch(...args),
  unzip,
  now = Date.now,
  windowFiles = GDELT_WINDOW_FILES,
  maxEvents = MAX_GDELT_EVENTS,
  maxZipBytes = GDELT_MAX_ZIP_BYTES,
  lastUpdateUrl = GDELT_LASTUPDATE_URL,
  signal,
} = {}) {
  if (typeof fetchImpl !== 'function')
    throw new TypeError('GDELT requires a fetch implementation');
  if (typeof unzip !== 'function')
    throw new TypeError('GDELT requires a ZIP reader');

  const latestResponse = await fetchImpl(lastUpdateUrl, {
    signal,
    redirect: 'follow',
    headers: { accept: 'text/plain' },
  });
  if (!latestResponse.ok) {
    await cancelBody(latestResponse);
    throw new GdeltFeedError(
      'lastupdate_http',
      `GDELT lastupdate HTTP ${latestResponse.status}`,
    );
  }
  const latestText = await readResponseTextCapped(
    latestResponse,
    GDELT_MAX_LASTUPDATE_BYTES,
    signal,
  );
  const latest = parseGdeltLastUpdate(latestText);
  if (!latest) throw new GdeltFeedError('unparseable_lastupdate');

  const timestamps = timestampsForWindow(latest.timestamp, windowFiles);
  const files = await mapLimit(
    timestamps,
    GDELT_FETCH_CONCURRENCY,
    async (timestamp) => {
      const url = gdeltExportUrl(timestamp);
      try {
        const response = await fetchImpl(url, {
          signal,
          redirect: 'follow',
          headers: { accept: 'application/zip' },
        });
        if (!response.ok) {
          await cancelBody(response);
          return { timestamp, rows: null, error: `http_${response.status}` };
        }
        const buffer = await readResponseBytesCapped(
          response,
          maxZipBytes,
          signal,
        );
        const text = await unzip(buffer);
        const rows = parseGdeltExportCsv(text);
        if (!rows)
          return { timestamp, rows: null, error: 'unparseable_export' };
        return { timestamp, rows, error: null };
      } catch (error) {
        if (signal?.aborted) throw error;
        return {
          timestamp,
          rows: null,
          error: String(error?.code ?? error?.message ?? 'fetch_failed'),
        };
      }
    },
  );

  const newest = files[0];
  if (!newest?.rows || newest.rows.length === 0)
    throw new GdeltFeedError('upstream', 'GDELT newest export unavailable');

  const allRows = files.flatMap((file) => file.rows ?? []);
  const newestMs = parseGdeltTimestamp(latest.timestamp);
  const windowStart =
    newestMs - (timestamps.length - 1) * GDELT_FILE_INTERVAL_MS;
  const windowEnd = newestMs + GDELT_FILE_INTERVAL_MS;
  const normalized = normalizeGdeltExportRows(allRows, {
    maxEvents,
    windowStartMs: windowStart,
    windowEndMs: windowEnd,
  });
  if (!normalized || normalized.rows.length === 0)
    throw new GdeltFeedError('unparseable');

  return {
    rows: normalized.rows,
    generatedAt: now(),
    windowStart,
    windowEnd,
    totalRows: allRows.length,
    uniqueRows: normalized.uniqueRows,
    truncated: normalized.truncated,
    dropped: normalized.dropped,
    missingFiles: files.filter((file) => !file.rows).length,
    stale: false,
  };
}
