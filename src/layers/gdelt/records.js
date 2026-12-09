/**
 * GDELT 2.0 Event export parsing and normalization.
 *
 * The canonical 2.0 event stream is a tab-separated, headerless CSV with 61
 * columns, published every 15 minutes as `<timestamp>.export.CSV.zip`. The
 * fields used here are the ones the layer draws and answers questions from:
 * `GlobalEventID` is the deduplication key, `DATEADDED` is the publication
 * instant, and `ActionGeo_*` is GDELT's own geocoding of the event location.
 *
 * Geocoding order is action location, then actor 1, then actor 2. A row with
 * no usable GDELT geography is dropped rather than shown at (0, 0): a wrong
 * location is worse than an absent event. No external geocoder is contacted;
 * the coordinates GDELT already resolved are the layer's geocoder.
 *
 * A structurally malformed document returns null so the caller can keep its
 * last good snapshot. Individual unusable rows are skipped and counted.
 *
 * @module layers/gdelt/records
 */
import { msg } from '../../i18n/marker.js';

/** Hard ceiling on rows kept from one merged snapshot. */
export const MAX_GDELT_EVENTS = 2500;

/** The provider name the source and layer agree on. */
export const GDELT_PROVIDER = 'gdelt';

/**
 * GDELT's 61 column positions, zero-based. Keeping them named makes the
 * parser reviewable against the published Event table instead of relying on
 * scatter-shot magic indexes.
 */
const COL = Object.freeze({
  id: 0,
  day: 1,
  actor1Code: 5,
  actor1Name: 6,
  actor1Country: 7,
  actor2Code: 15,
  actor2Name: 16,
  actor2Country: 17,
  eventCode: 26,
  eventRootCode: 28,
  quadClass: 29,
  goldstein: 30,
  mentions: 31,
  sources: 32,
  articles: 33,
  tone: 34,
  actor1GeoType: 35,
  actor1GeoName: 36,
  actor1GeoLat: 40,
  actor1GeoLong: 41,
  actor2GeoType: 43,
  actor2GeoName: 44,
  actor2GeoLat: 48,
  actor2GeoLong: 49,
  actionGeoType: 51,
  actionGeoName: 52,
  actionGeoCountry: 53,
  actionGeoLat: 56,
  actionGeoLong: 57,
  dateAdded: 59,
  sourceUrl: 60,
});

/** CAMEO root event categories used as the layer's readable event type. */
export const CAMEO_ROOT_LABELS = Object.freeze({
  '01': msg('Make public statement'),
  '02': msg('Appeal'),
  '03': msg('Express intent to cooperate'),
  '04': msg('Consult'),
  '05': msg('Engage in diplomatic cooperation'),
  '06': msg('Engage in material cooperation'),
  '07': msg('Provide aid'),
  '08': msg('Yield'),
  '09': msg('Investigate'),
  10: msg('Demand'),
  11: msg('Disapprove'),
  12: msg('Reject'),
  13: msg('Threaten'),
  14: msg('Protest'),
  15: msg('Exhibit force posture'),
  16: msg('Reduce relations'),
  17: msg('Coerce'),
  18: msg('Assault'),
  19: msg('Fight'),
  20: msg('Use unconventional mass violence'),
});

/** Legend order: conflict first, cooperative events last. The layer owns
 * the translated labels; this list only fixes the order and the classes. */
export const QUAD_CLASS_LEGEND = Object.freeze([4, 3, 2, 1]);

function asText(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text || null;
}

function asFinite(value) {
  // Number('') === 0: an empty CSV cell must not become a coordinate.
  if (value == null || (typeof value === 'string' && value.trim() === ''))
    return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function asCount(value) {
  const number = asFinite(value);
  if (number == null) return 0;
  return Math.max(0, Math.trunc(number));
}

function validLatLon(lat, lon) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lon) <= 180 &&
    // GDELT sometimes reports 0,0 for a place it could not resolve. Null
    // Island is not a location: dropping the row is better than drawing it.
    !(lat === 0 && lon === 0)
  );
}

/**
 * Parse GDELT's compact UTC timestamps: `YYYYMMDDHHMMSS`.
 * @param {unknown} value
 * @returns {number|null} epoch milliseconds, or null for an invalid instant.
 */
export function parseGdeltTimestamp(value) {
  const text = asText(value);
  const match = text
    ? /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(text)
    : null;
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const ms = Date.UTC(year, month - 1, day, hour, minute, second);
  const date = new Date(ms);
  // Date.UTC rolls invalid values over (month 13 becomes January), so check
  // that every component came back exactly as written.
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    date.getUTCHours() !== hour ||
    date.getUTCMinutes() !== minute ||
    date.getUTCSeconds() !== second
  )
    return null;
  return ms;
}

/** Parse GDELT's calendar day (`YYYYMMDD`) as UTC midnight. */
export function parseGdeltDay(value) {
  const text = asText(value);
  if (!text || !/^\d{8}$/.test(text)) return null;
  return parseGdeltTimestamp(`${text}000000`);
}

/**
 * Split one GDELT export document into rows. A single short line invalidates
 * the document: the upstream table is fixed-width, so a short line means the
 * archive is corrupt and the caller should not treat it as an empty feed.
 * @param {unknown} text
 * @returns {string[][]|null}
 */
export function parseGdeltExportCsv(text) {
  if (typeof text !== 'string') return null;
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    const fields = line.split('\t');
    if (fields.length < 61) return null;
    rows.push(fields.length > 61 ? fields.slice(0, 61) : fields);
  }
  return rows.length ? rows : null;
}

/**
 * Resolve one row's position from GDELT's three geocoded candidates.
 * `Geo_Type` 0 means "no geography"; a candidate with a usable type and
 * in-range coordinates wins.
 */
function pickGeo(row) {
  const candidates = [
    {
      precision: 'action',
      type: asFinite(row[COL.actionGeoType]),
      lat: asFinite(row[COL.actionGeoLat]),
      lon: asFinite(row[COL.actionGeoLong]),
      name: asText(row[COL.actionGeoName]),
    },
    {
      precision: 'actor1',
      type: asFinite(row[COL.actor1GeoType]),
      lat: asFinite(row[COL.actor1GeoLat]),
      lon: asFinite(row[COL.actor1GeoLong]),
      name: asText(row[COL.actor1GeoName]),
    },
    {
      precision: 'actor2',
      type: asFinite(row[COL.actor2GeoType]),
      lat: asFinite(row[COL.actor2GeoLat]),
      lon: asFinite(row[COL.actor2GeoLong]),
      name: asText(row[COL.actor2GeoName]),
    },
  ];
  for (const candidate of candidates) {
    if (!(candidate.type > 0)) continue;
    if (!validLatLon(candidate.lat, candidate.lon)) continue;
    return candidate;
  }
  return null;
}

function joinActors(actor1, actor2) {
  const parts = [actor1, actor2].filter(Boolean);
  return parts.length ? parts.join(' / ') : null;
}

function readActor1(row) {
  return asText(row[COL.actor1Name]) ?? asText(row[COL.actor1Code]);
}

function readActor2(row) {
  return asText(row[COL.actor2Name]) ?? asText(row[COL.actor2Code]);
}

function readQuadClass(value) {
  const quad = asFinite(value);
  return quad === 1 || quad === 2 || quad === 3 || quad === 4 ? quad : 0;
}

function readCountry(row) {
  return (
    asText(row[COL.actionGeoCountry]) ??
    asText(row[COL.actor1Country]) ??
    asText(row[COL.actor2Country])
  );
}

/** A stable id for the rare row that arrives without a GlobalEventID. */
function fallbackStableId(row, geo, timeMs) {
  const eventCode = asText(row[COL.eventCode]) ?? 'unknown';
  const day = asText(row[COL.day]) ?? String(timeMs);
  const actor1 = asText(row[COL.actor1Code]) ?? '';
  const actor2 = asText(row[COL.actor2Code]) ?? '';
  return [
    'gdelt:composite',
    eventCode,
    day,
    geo.lat.toFixed(3),
    geo.lon.toFixed(3),
    actor1,
    actor2,
  ].join(':');
}

function eventType(eventRootCode) {
  return (
    CAMEO_ROOT_LABELS[String(eventRootCode ?? '').padStart(2, '0')] ??
    msg('Other event')
  );
}

/** One normalized event shape, shared by the export and proxy paths. */
function mapEventRow({
  stableId,
  lat,
  lon,
  timeMs,
  eventDayMs,
  eventCode,
  eventRootCode,
  quadClass,
  type,
  subType,
  actors,
  country,
  geoName,
  geoPrecision,
  mentions,
  sources,
  articles,
  tone,
  goldstein,
  sourceUrl,
}) {
  return {
    stableId,
    provider: GDELT_PROVIDER,
    lat,
    lon,
    timeMs,
    eventDayMs,
    eventCode,
    eventRootCode,
    quadClass,
    type,
    subType,
    actors,
    country,
    geoName,
    geoPrecision,
    mentions,
    sources,
    articles,
    tone,
    goldstein,
    sourceUrl,
  };
}

function keepBetter(rowsById, row) {
  const previous = rowsById.get(row.stableId);
  if (!previous) {
    rowsById.set(row.stableId, row);
    return;
  }
  // The same GlobalEventID appears again as later mentions arrive. Keep the
  // observation with the most mentions, then the newest publication instant.
  if (
    row.mentions > previous.mentions ||
    (row.mentions === previous.mentions &&
      (row.timeMs ?? 0) > (previous.timeMs ?? 0))
  )
    rowsById.set(row.stableId, row);
}

function finalize(rowsById, maxEvents) {
  const sorted = [...rowsById.values()].sort(
    (left, right) =>
      (right.mentions ?? 0) - (left.mentions ?? 0) ||
      (right.timeMs ?? 0) - (left.timeMs ?? 0) ||
      left.stableId.localeCompare(right.stableId),
  );
  const limit = Number.isFinite(maxEvents)
    ? Math.max(0, Math.floor(maxEvents))
    : MAX_GDELT_EVENTS;
  return {
    rows: sorted.slice(0, limit),
    uniqueRows: sorted.length,
    truncated: sorted.length > limit,
  };
}

/**
 * Normalize raw GDELT 2.0 export rows.
 *
 * @param {unknown} input Array of 61-column rows.
 * @param {object} [options]
 * @param {number} [options.maxEvents] Row ceiling after deduplication.
 * @param {number|null} [options.windowStartMs] Drop rows older than this.
 * @param {number|null} [options.windowEndMs] Drop rows newer than this.
 * @returns {{rows: object[], uniqueRows: number, truncated: boolean,
 *   dropped: number}|null} null only when the document is not a row array.
 */
export function normalizeGdeltExportRows(
  input,
  {
    maxEvents = MAX_GDELT_EVENTS,
    windowStartMs = null,
    windowEndMs = null,
  } = {},
) {
  if (!Array.isArray(input)) return null;
  const rowsById = new Map();
  let dropped = 0;
  for (const raw of input) {
    if (!Array.isArray(raw) || raw.length < 61) {
      dropped += 1;
      continue;
    }
    const geo = pickGeo(raw);
    if (!geo) {
      dropped += 1;
      continue;
    }
    const timeMs =
      parseGdeltTimestamp(raw[COL.dateAdded]) ?? parseGdeltDay(raw[COL.day]);
    if (timeMs == null) {
      dropped += 1;
      continue;
    }
    if (
      (windowStartMs != null && timeMs < windowStartMs) ||
      (windowEndMs != null && timeMs > windowEndMs)
    )
      continue;

    const eventCode = asText(raw[COL.eventCode]);
    const eventRootCode = asText(raw[COL.eventRootCode]);
    const quadClass = readQuadClass(raw[COL.quadClass]);
    const actor1 = readActor1(raw);
    const actor2 = readActor2(raw);
    const explicitId = asText(raw[COL.id]);
    const stableId = explicitId
      ? `gdelt:${explicitId}`
      : fallbackStableId(raw, geo, timeMs);

    keepBetter(
      rowsById,
      mapEventRow({
        stableId,
        lat: geo.lat,
        lon: geo.lon,
        timeMs,
        eventDayMs: parseGdeltDay(raw[COL.day]),
        eventCode,
        eventRootCode,
        quadClass,
        type: eventType(eventRootCode),
        subType: eventCode,
        actors: joinActors(actor1, actor2),
        country: readCountry(raw),
        geoName: geo.name,
        geoPrecision: geo.precision,
        mentions: asCount(raw[COL.mentions]),
        sources: asCount(raw[COL.sources]),
        articles: asCount(raw[COL.articles]),
        tone: asFinite(raw[COL.tone]),
        goldstein: asFinite(raw[COL.goldstein]),
        sourceUrl: asText(raw[COL.sourceUrl]),
      }),
    );
  }
  return { ...finalize(rowsById, maxEvents), dropped };
}

function prefixedId(value) {
  const text = asText(value);
  if (!text) return null;
  return text.startsWith('gdelt:') ? text : `gdelt:${text}`;
}

/**
 * Validate a proxy payload that already contains normalized rows.
 *
 * The provider is the normalizer, but a cached or fixture payload still
 * crosses an HTTP boundary. This second validation keeps a malformed or empty
 * payload from replacing the displayed globe, and deduplicates it the same way
 * the export parser does.
 *
 * @param {unknown} payload `{rows: [...]}` or a bare row array.
 * @param {{maxEvents?: number}} [options]
 * @returns {{rows: object[], uniqueRows: number, truncated: boolean,
 *   dropped: number}|null}
 */
export function normalizeGdeltSnapshot(
  payload,
  { maxEvents = MAX_GDELT_EVENTS } = {},
) {
  const input = Array.isArray(payload) ? payload : payload?.rows;
  if (!Array.isArray(input)) return null;
  const rowsById = new Map();
  let dropped = 0;
  for (const raw of input) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      dropped += 1;
      continue;
    }
    const stableId = prefixedId(raw.stableId ?? raw.id);
    const lat = asFinite(raw.lat);
    const lon = asFinite(raw.lon);
    const timeMs = asFinite(raw.timeMs);
    if (!stableId || !validLatLon(lat, lon) || timeMs == null) {
      dropped += 1;
      continue;
    }
    const quadClass = readQuadClass(raw.quadClass);
    const eventRootCode = asText(raw.eventRootCode);
    keepBetter(
      rowsById,
      mapEventRow({
        stableId,
        lat,
        lon,
        timeMs,
        eventDayMs: asFinite(raw.eventDayMs),
        eventCode: asText(raw.eventCode) ?? asText(raw.subType),
        eventRootCode,
        quadClass,
        type: asText(raw.type) ?? eventType(eventRootCode),
        subType: asText(raw.subType) ?? asText(raw.eventCode),
        actors: asText(raw.actors),
        country: asText(raw.country),
        geoName: asText(raw.geoName),
        geoPrecision: asText(raw.geoPrecision),
        mentions: asCount(raw.mentions),
        sources: asCount(raw.sources),
        articles: asCount(raw.articles),
        tone: asFinite(raw.tone),
        goldstein: asFinite(raw.goldstein),
        sourceUrl: asText(raw.sourceUrl),
      }),
    );
  }
  if (rowsById.size === 0) return null;
  return { ...finalize(rowsById, maxEvents), dropped };
}
