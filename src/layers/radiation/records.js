/**
 * Ambient dose-rate stations and space-radiation readings, as plain data.
 *
 * Shared by the server proxy (`server/providers/radiation.js`) and the layer,
 * so one decoder decides what a reading is and both ends agree on it. Pure: no
 * DOM, no i18n copy — the layer translates at its presentation boundary.
 *
 * Networks differ in what they measure:
 *  - BfS ODL publishes gamma dose rate in µSv/h, one hourly value per station.
 *  - Health Canada's FPSN publishes the same quantity in nSv/h.
 *  - Safecast publishes Geiger counts per minute (cpm), so its values are
 *    converted with the project's documented 334 cpm = 1 µSv/h and marked
 *    `estimated`, because a cpm figure is not a calibrated dose rate.
 *  - radmon.org publishes counts per minute per volunteer station together
 *    with the station owner's own cpm-to-µSv/h factor, so its rows use that
 *    factor and are still marked `estimated`.
 *  - uRADMonitor publishes the same pair (counts per minute plus the unit's
 *    factory factor) but only for the units an account owns or was granted
 *    access to, so its rows need credentials on the server side.
 *  - wostrahlung.de aggregates national networks (Europe and the United
 *    States). Its feeds already publish a dose rate in µSv/h, and every row
 *    names the operator that measured it, so the row keeps that credit.
 * @module layers/radiation/records
 */

import { msg } from '../../i18n/marker.js';

/** Attribution travels with the data, not just the credits panel. */
export const RADIATION_NETWORKS = Object.freeze({
  bfs: Object.freeze({
    // i18n-ignore: network operator name
    label: 'BfS ODL',
    operator: 'Bundesamt für Strahlenschutz',
    coverage: 'Germany',
    scale: 'Gamma dose rate',
  }),
  canada: Object.freeze({
    // i18n-ignore: network operator name
    label: 'Health Canada FPSN',
    operator: 'Health Canada',
    coverage: 'Canada',
    scale: 'Gamma dose rate',
  }),
  safecast: Object.freeze({
    // i18n-ignore: network operator name
    label: 'Safecast',
    operator: 'Safecast',
    coverage: 'Worldwide, volunteer',
    scale: 'Geiger counts',
  }),
  radmon: Object.freeze({
    label: 'radmon.org',
    operator: 'radmon.org contributors',
    coverage: 'Worldwide, volunteer',
    scale: 'Geiger counts',
  }),
  uradmonitor: Object.freeze({
    // i18n-ignore: network operator name
    label: 'uRADMonitor',
    operator: 'uRADMonitor network',
    coverage: 'Worldwide, volunteer',
    scale: 'Geiger counts',
    /** Reads only the units of one account, so the server needs its keys. */
    requiresKey: true,
  }),
  wostrahlung: Object.freeze({
    // i18n-ignore: network operator name
    label: 'wostrahlung.de',
    operator: 'wostrahlung.de aggregator',
    coverage: 'Europe and the United States',
    scale: 'Gamma dose rate',
    /** Relays national networks, so each row names its own upstream. */
    aggregated: true,
  }),
});

/**
 * Bands a station's reading is coloured by. Background on Earth is roughly
 * 0.05–0.2 µSv/h; 1 µSv/h is about ten times natural background and is where a
 * public network's own attention thresholds usually start.
 */
export const DOSE_BANDS = Object.freeze([
  Object.freeze({
    id: 'background',
    label: msg('Background'),
    max: 0.1,
    color: '#35d6a4',
  }),
  Object.freeze({
    id: 'normal',
    label: msg('Natural background'),
    max: 0.3,
    color: '#8fdc4a',
  }),
  Object.freeze({
    id: 'elevated',
    label: msg('Elevated'),
    max: 1,
    color: '#f5b53d',
  }),
  Object.freeze({
    id: 'high',
    label: msg('High'),
    max: Infinity,
    color: '#f4626a',
  }),
]);

/** Geiger counts per µSv/h for a Safecast bGeigie-style counter. */
export const SAFECAST_CPM_PER_USVH = 334;

/** A station reading older than this is not shown as current. */
export const READING_MAX_AGE_MS = 6 * 60 * 60 * 1000;
/** Safecast is a volunteer archive: keep its window wider and flag the age. */
export const SAFECAST_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
/**
 * Bound on one snapshot's stations, whatever the networks send. The snapshot
 * is a shared display and transport budget, so it is deliberately larger than
 * any one network's share.
 */
export const MAX_STATIONS = 5000;

/**
 * Bound on what one network may contribute to a snapshot.
 *
 * Without this, one upstream that returns thousands of rows can spend the
 * whole snapshot budget before the other networks are merged. Two thousand
 * leaves the live BfS and Wostrahlung populations intact while keeping any
 * single network to two fifths of the 5,000-row snapshot budget.
 */
export const MAX_STATIONS_PER_NETWORK = 2000;

/**
 * A shared admission sink: it enforces a per-network cap while a decoder
 * reads, and reports the first row that did not fit. The callback is what
 * makes the cap exact: it fires only when a valid row exists beyond the cap,
 * so a payload with exactly `maxStations` rows is not marked truncated.
 * @param {object} [options]
 * @param {number} [options.maxStations]
 * @param {() => void} [options.onTruncated]
 * @returns {{rows: Array<object>, full: boolean, push: (row: object) => boolean}}
 */
function stationSink({
  maxStations = MAX_STATIONS_PER_NETWORK,
  onTruncated,
} = {}) {
  const cap = Number.isFinite(maxStations)
    ? Math.max(0, Math.floor(maxStations))
    : MAX_STATIONS_PER_NETWORK;
  const rows = [];
  let full = false;
  return {
    rows,
    get full() {
      return full;
    },
    push(row) {
      if (full) return false;
      if (rows.length >= cap) {
        full = true;
        if (typeof onTruncated === 'function') onTruncated();
        return false;
      }
      rows.push(row);
      return true;
    },
  };
}

/**
 * Keep at most `limit` rows for each network, preserving the incoming order.
 * @param {Array<object>} rows Normalized station rows.
 * @param {number} [limit] Per-network row cap.
 * @returns {Array<object>}
 */
export function capStationsPerNetwork(rows, limit = MAX_STATIONS_PER_NETWORK) {
  if (!Array.isArray(rows)) return [];
  const sinks = new Map();
  const kept = [];
  for (const row of rows) {
    const network = row?.network;
    let sink = sinks.get(network);
    if (!sink) {
      sink = stationSink({ maxStations: limit });
      sinks.set(network, sink);
    }
    if (!sink.full && sink.push(row)) kept.push(row);
  }
  return kept;
}

/**
 * Choose at most `limit` rows by taking turns across networks. This keeps the
 * shared budget from going entirely to the networks that merely come first.
 * Networks take turns in the order they first appear; if `limit` is smaller
 * than the number of networks, only the first networks in that order fit. The
 * result keeps the incoming order for a stable API response.
 *
 * The per-network caps still apply before this helper. This only decides how
 * the shared snapshot budget is spent once those caps have been reached.
 * @param {Array<object>} rows Normalized station rows.
 * @param {number} [limit] Shared snapshot budget.
 * @returns {Array<object>}
 */
export function selectStationsWithinBudget(rows, limit = MAX_STATIONS) {
  if (!Array.isArray(rows)) return [];
  const cap = Number.isFinite(limit)
    ? Math.max(0, Math.floor(limit))
    : MAX_STATIONS;
  const candidates = rows.filter(Boolean);
  if (cap >= candidates.length) return candidates.slice();
  if (cap === 0) return [];

  /** @type {Map<string, Array<object>>} Network → its rows, in input order. */
  const networks = new Map();
  for (const row of candidates) {
    const network = typeof row.network === 'string' ? row.network : '';
    const group = networks.get(network);
    if (group) group.push(row);
    else networks.set(network, [row]);
  }

  const groups = [...networks.values()];
  const picked = new Set();
  for (let index = 0; picked.size < cap; index += 1) {
    let progressed = false;
    for (const group of groups) {
      if (index >= group.length) continue;
      picked.add(group[index]);
      progressed = true;
      if (picked.size >= cap) break;
    }
    if (!progressed) break;
  }
  return candidates.filter((row) => picked.has(row));
}

const isFiniteNumber = (value) => Number.isFinite(value);

/**
 * The band a dose rate falls in.
 * @param {number} usvh
 * @returns {{id: string, label: string, max: number, color: string}|null}
 */
export function doseBand(usvh) {
  if (!isFiniteNumber(usvh) || usvh < 0) return null;
  return DOSE_BANDS.find((band) => usvh < band.max) ?? DOSE_BANDS.at(-1);
}

/** ISO string for an upstream timestamp, or null when it is not one. */
function isoTime(value, { seconds = false } = {}) {
  if (isFiniteNumber(value)) {
    const ms = value > 1e12 ? value : value * (seconds ? 1000 : 1);
    const at = new Date(ms);
    return Number.isFinite(at.getTime()) ? at.toISOString() : null;
  }
  if (typeof value !== 'string' || !value.trim()) return null;
  const at = new Date(value);
  return Number.isFinite(at.getTime()) ? at.toISOString() : null;
}

function coordinate(value) {
  const number = typeof value === 'string' ? Number(value) : value;
  return isFiniteNumber(number) ? number : null;
}

/**
 * A validated station row, or null when the source row cannot be placed or
 * dated. One malformed row must not condemn a whole network's snapshot.
 */
function station(row) {
  if (!row) return null;
  const lat = coordinate(row.lat);
  const lon = coordinate(row.lon);
  const usvh = coordinate(row.usvh);
  if (lat === null || lon === null || usvh === null) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || usvh < 0) return null;
  return {
    id: String(row.id || ''),
    network: row.network,
    name: typeof row.name === 'string' ? row.name.slice(0, 120) : '',
    lat,
    lon,
    usvh,
    at: row.at || null,
    ...(row.origin ? { origin: String(row.origin).slice(0, 80) } : {}),
    ...(row.estimated ? { estimated: true } : {}),
  };
}

/**
 * BfS ODL `odlinfo_odl_1h_latest`: one hourly gamma value per station.
 * @param {object} payload GeoJSON FeatureCollection.
 * @param {object} [options]
 * @param {number} [options.maxStations]
 * @param {() => void} [options.onTruncated]
 * @returns {Array<object>|null} Rows, or null when the payload is not one.
 */
export function normalizeBfsSnapshot(payload, options = {}) {
  const features = payload?.features;
  if (!Array.isArray(features)) return null;
  const sink = stationSink(options);
  for (const feature of features) {
    if (sink.full) break;
    const geometry = feature?.geometry;
    const properties = feature?.properties;
    if (geometry?.type !== 'Point' || !Array.isArray(geometry.coordinates))
      continue;
    const [lon, lat] = geometry.coordinates;
    const row = station({
      id: properties?.kenn || properties?.id,
      network: 'bfs',
      name: properties?.name,
      lat,
      lon,
      usvh: properties?.value,
      at: isoTime(properties?.end_measure || properties?.start_measure),
    });
    if (row && !sink.push(row)) break;
  }
  return sink.rows;
}

/**
 * Health Canada FPSN readings: nSv/h in `latest_value_nSvHr`.
 * @param {object} payload GeoJSON FeatureCollection.
 * @param {object} [options]
 * @param {number} [options.maxStations]
 * @param {() => void} [options.onTruncated]
 * @returns {Array<object>|null}
 */
export function normalizeCanadaSnapshot(payload, options = {}) {
  const features = payload?.features;
  if (!Array.isArray(features)) return null;
  const sink = stationSink(options);
  for (const feature of features) {
    if (sink.full) break;
    const geometry = feature?.geometry;
    const properties = feature?.properties;
    if (geometry?.type !== 'Point' || !Array.isArray(geometry.coordinates))
      continue;
    const [lon, lat] = geometry.coordinates;
    const nSvHr = coordinate(properties?.latest_value_nSvHr);
    if (nSvHr === null) continue;
    const row = station({
      id: properties?.location_name || properties?.OBJECTID,
      network: 'canada',
      name: properties?.location_name,
      lat,
      lon,
      usvh: nSvHr / 1000,
      at: isoTime(properties?.time),
    });
    if (row && !sink.push(row)) break;
  }
  return sink.rows;
}

/**
 * Safecast measurements: `value` in cpm, newest first is not guaranteed, so
 * every row carries its capture time and stale rows are dropped.
 * @param {unknown} payload Array of measurement records.
 * @param {object} [options]
 * @param {number} [options.now]
 * @param {number} [options.maxAgeMs]
 * @param {number} [options.maxStations]
 * @param {() => void} [options.onTruncated]
 * @returns {Array<object>|null}
 */
export function normalizeSafecastSnapshot(
  payload,
  {
    now = Date.now(),
    maxAgeMs = SAFECAST_MAX_AGE_MS,
    maxStations = MAX_STATIONS_PER_NETWORK,
    onTruncated,
  } = {},
) {
  if (!Array.isArray(payload)) return null;
  const sink = stationSink({ maxStations, onTruncated });
  for (const measurement of payload) {
    if (sink.full) break;
    const value = coordinate(measurement?.value);
    if (value === null || value < 0) continue;
    const unit = String(measurement?.unit || '').toLowerCase();
    const usvh = unit === 'cpm' ? value / SAFECAST_CPM_PER_USVH : value;
    const at = isoTime(measurement?.captured_at);
    if (!at) continue;
    if (now - Date.parse(at) > maxAgeMs) continue;
    const row = station({
      id:
        measurement?.id || `${measurement?.latitude},${measurement?.longitude}`,
      network: 'safecast',
      name: measurement?.location_name || '',
      lat: measurement?.latitude,
      lon: measurement?.longitude,
      usvh,
      at,
      estimated: unit === 'cpm',
    });
    if (row && !sink.push(row)) break;
  }
  return sink.rows;
}

/**
 * Indices in radmon.org's combined station list.
 *
 * `function=getcombinedlistjson` answers one array of parallel columns rather
 * than objects: names at 0-1, counts at 7, a status flag at 8, coordinates at
 * 10-11 and one cpm-to-µSv/h factor per station at 13.
 */
const RADMON = Object.freeze({
  users: 0,
  locations: 1,
  cpms: 7,
  statuses: 8,
  latitudes: 10,
  longitudes: 11,
  factors: 13,
  generatedAt: 14,
});

/**
 * radmon.org volunteer stations, one row per station that is reporting.
 *
 * Only stations with the `0` (normal) status flag are kept: `1` is dormant and
 * `2` is experiment mode, and a station its own owner has taken out of normal
 * service is not a background reading. Each reading is the station's count
 * rate scaled by the factor its owner published for that counter.
 * @param {unknown} payload The combined-list array.
 * @param {object} [options]
 * @param {number} [options.maxStations]
 * @param {() => void} [options.onTruncated]
 * @returns {Array<object>|null}
 */
export function normalizeRadmonSnapshot(payload, options = {}) {
  if (!Array.isArray(payload) || payload.length <= RADMON.generatedAt)
    return null;
  const users = payload[RADMON.users];
  const locations = payload[RADMON.locations];
  const cpms = payload[RADMON.cpms];
  const statuses = payload[RADMON.statuses];
  const latitudes = payload[RADMON.latitudes];
  const longitudes = payload[RADMON.longitudes];
  const factors = payload[RADMON.factors];
  const columns = [users, cpms, statuses, latitudes, longitudes, factors];
  if (!columns.every(Array.isArray)) return null;
  const at = isoTime(payload[RADMON.generatedAt], { seconds: true });
  const names = Array.isArray(locations) ? locations : [];
  const sink = stationSink(options);
  const length = Math.min(...columns.map((column) => column.length));
  for (let index = 0; index < length; index += 1) {
    if (sink.full) break;
    if (String(statuses[index]) !== '0') continue;
    const cpm = coordinate(cpms[index]);
    const factor = coordinate(factors[index]);
    if (cpm === null || factor === null) continue;
    if (cpm <= 0 || factor <= 0 || factor > 1) continue;
    const row = station({
      id: users[index],
      network: 'radmon',
      name: names[index] || users[index],
      lat: latitudes[index],
      lon: longitudes[index],
      usvh: cpm * factor,
      at,
      estimated: true,
    });
    if (row && !sink.push(row)) break;
  }
  return sink.rows;
}

/**
 * uRADMonitor units, as `GET /api/v1/devices` returns them.
 *
 * Unlike the other volunteer networks this one is not public: the endpoint
 * answers the units an account owns or was granted access to, and refuses the
 * rest (`Access denied for this device`). So a row is only read when the answer
 * carries it, and an account with no units yields an empty list — which is a
 * real answer, not a failure.
 *
 * Each unit reports its Geiger counts in `last_cpm` and the factory factor that
 * turns them into a dose rate, exactly like radmon.org. `timelast` is when the
 * unit last uploaded, in seconds.
 * @param {unknown} payload Array of units.
 * @param {object} [options]
 * @param {number} [options.now]
 * @param {number} [options.maxAgeMs]
 * @param {number} [options.maxStations]
 * @param {() => void} [options.onTruncated]
 * @returns {Array<object>|null}
 */
export function normalizeUradmonitorSnapshot(
  payload,
  {
    now = Date.now(),
    maxAgeMs = READING_MAX_AGE_MS,
    maxStations = MAX_STATIONS_PER_NETWORK,
    onTruncated,
  } = {},
) {
  if (!Array.isArray(payload)) return null;
  const sink = stationSink({ maxStations, onTruncated });
  for (const unit of payload) {
    if (sink.full) break;
    if (!unit || typeof unit !== 'object') continue;
    // 1 is online; null is a unit that stopped reporting.
    if (Number(unit.status) !== 1) continue;
    const cpm = coordinate(unit.last_cpm) ?? coordinate(unit.last_cpm2) ?? null;
    const factor = coordinate(unit.factor);
    if (cpm === null || factor === null) continue;
    if (cpm <= 0 || factor <= 0 || factor > 1) continue;
    const at = isoTime(unit.timelast, { seconds: true });
    if (!at) continue;
    if (now - Date.parse(at) > maxAgeMs) continue;
    const row = station({
      id: unit.id,
      network: 'uradmonitor',
      name:
        [unit.city, unit.country]
          .map((part) => (typeof part === 'string' ? part.trim() : ''))
          .filter(Boolean)
          .join(', ') ||
        unit.note ||
        unit.id,
      lat: unit.latitude,
      lon: unit.longitude,
      usvh: cpm * factor,
      at,
      estimated: true,
    });
    if (row && !sink.push(row)) break;
  }
  return sink.rows;
}

/**
 * Wostrahlung's regional feeds and the most rows each may contribute.
 *
 * Both routes that build a snapshot (the server route and the packaged
 * shells' in-page one) read this list, so a cap or a URL cannot drift between
 * them. The host is also in the shells' `/api/upstream` allowlist
 * (`ios/GodsEyeView/LiveApi.swift`, `android/.../LiveApi.java`), which a test
 * keeps in step with this list.
 */
export const WOSTRAHLUNG_FEEDS = Object.freeze([
  Object.freeze({
    id: 'eu',
    url: 'https://wostrahlung.de/api/eu',
    limit: 1400,
  }),
  Object.freeze({
    id: 'us',
    url: 'https://wostrahlung.de/api/us',
    limit: 200,
  }),
]);

/**
 * The national networks behind wostrahlung.de, keyed by the `src` code its
 * feeds publish (or by the country code when a feed omits `src`, as the US
 * feed does). The aggregator relays them under their own licences, so a
 * reading is credited to the operator that measured it, not only the relay.
 */
export const WOSTRAHLUNG_UPSTREAM = Object.freeze({
  at: 'BMLUK',
  be: 'FANC',
  ch: 'ENSI',
  cz: 'SÚJB',
  es: 'CSN',
  fi: 'STUK',
  ie: 'EPA Ireland',
  pl: 'PAA',
  pt: 'APA',
  se: 'SSM',
  sk: 'SHMÚ',
  us: 'EPA RadNet',
});

/**
 * A wostrahlung.de regional feed: one reading per station, already a dose
 * rate, with the national network named in `src` and the country in `cc`.
 *
 * The published unit is µSv/h. nSv/h is converted rather than mis-scaled if
 * the aggregator ever changes the unit, and any other unit is refused instead
 * of guessed. A station repeated inside one feed keeps its first row, and a
 * reading older than `READING_MAX_AGE_MS` is dropped: the feeds can carry a
 * monitor that stopped reporting days ago, and the layer has no age display to
 * tell it apart from a current one.
 * @param {unknown} payload `{ unit, updated, stations: [...] }`.
 * @param {number} [now] Clock for the freshness window.
 * @param {object} [options]
 * @param {number} [options.maxStations]
 * @param {() => void} [options.onTruncated]
 * @returns {Array<object>|null} Rows, or null when the payload is not a feed.
 */
export function normalizeWostrahlungSnapshot(
  payload,
  now = Date.now(),
  options = {},
) {
  if (!payload || typeof payload !== 'object') return null;
  const clock = isFiniteNumber(now) ? now : Date.now();
  const entries = payload.stations;
  if (!Array.isArray(entries)) return null;
  const unit =
    typeof payload.unit === 'string' ? payload.unit.trim().toLowerCase() : '';
  const scale =
    unit === '' || unit === 'µsv/h' || unit === 'usv/h'
      ? 1
      : unit === 'nsv/h'
        ? 1 / 1000
        : null;
  if (scale === null) return null;
  const sink = stationSink(options);
  const seen = new Set();
  for (const entry of entries) {
    if (sink.full) break;
    if (!entry || typeof entry !== 'object') continue;
    const value = coordinate(entry.v);
    if (value === null || value < 0) continue;
    const id = String(entry.id || '');
    if (id && seen.has(id)) continue;
    const at = isoTime(entry.ts);
    // An undated row is kept: there is nothing to compare it with.
    if (at && clock - Date.parse(at) > READING_MAX_AGE_MS) continue;
    const code = String(entry.src || entry.cc || '')
      .trim()
      .toLowerCase();
    const row = station({
      id,
      network: 'wostrahlung',
      name: entry.name,
      lat: entry.lat,
      lon: entry.lon,
      usvh: value * scale,
      at,
      origin: WOSTRAHLUNG_UPSTREAM[code] || code.toUpperCase() || '',
    });
    if (!row) continue;
    if (id) seen.add(id);
    if (!sink.push(row)) break;
  }
  return sink.rows;
}

/** Space-radiation bands, from GOES proton flux and the planetary K index. */
export const SPACE_BANDS = Object.freeze({
  calm: Object.freeze({ id: 'calm', label: msg('Quiet') }),
  elevated: Object.freeze({ id: 'elevated', label: msg('Elevated') }),
  storm: Object.freeze({ id: 'storm', label: msg('Storm') }),
});

const latestBy = (rows, key) =>
  rows.reduce(
    (latest, row) =>
      !latest || Date.parse(row[key]) > Date.parse(latest[key]) ? row : latest,
    null,
  );

/**
 * The newest ≥10 MeV proton flux and planetary K index.
 *
 * Thresholds follow NOAA's own scale use: proton flux at 10 pfu marks a solar
 * radiation storm (S1), and Kp 5 a geomagnetic storm (G1).
 * @param {object} payload
 * @param {Array<object>} [payload.protons] GOES integral protons.
 * @param {Array<object>} [payload.kp] Planetary K index, one-minute rows.
 * @returns {object|null}
 */
export function normalizeSpaceReadings({ protons, kp } = {}) {
  const protonRows = Array.isArray(protons)
    ? protons
        .filter((row) => /10\s*MeV/.test(String(row?.energy || '')))
        .map((row) => ({
          flux: coordinate(row?.flux),
          at: isoTime(row?.time_tag),
        }))
        .filter((row) => row.flux !== null && row.flux >= 0 && row.at)
    : [];
  const kpRows = Array.isArray(kp)
    ? kp
        .map((row) => ({
          kp: coordinate(row?.kp_index),
          at: isoTime(row?.time_tag),
        }))
        .filter((row) => row.kp !== null && row.at)
    : [];
  const proton = latestBy(protonRows, 'at');
  const kpRow = latestBy(kpRows, 'at');
  if (!proton && !kpRow) return null;
  return {
    protonFlux: proton ? proton.flux : null,
    protonAt: proton?.at || null,
    kp: kpRow ? kpRow.kp : null,
    kpAt: kpRow?.at || null,
    band:
      (proton && proton.flux >= 10) || (kpRow && kpRow.kp >= 5)
        ? 'storm'
        : (proton && proton.flux >= 1) || (kpRow && kpRow.kp >= 4)
          ? 'elevated'
          : 'calm',
  };
}

/**
 * Validate the server's answer before it may replace displayed stations.
 * @param {unknown} payload
 * @returns {{stations: Array<object>, space: object|null, sources: Array<object>, fetchedAt: number}|null}
 */
export function normalizeRadiationSnapshot(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const stations = Array.isArray(payload.stations) ? payload.stations : [];
  const rows = [];
  const sinks = new Map();
  for (const raw of stations) {
    if (rows.length >= MAX_STATIONS) break;
    const network = raw?.network;
    if (typeof network !== 'string' || !RADIATION_NETWORKS[network]) continue;
    let sink = sinks.get(network);
    if (!sink) {
      sink = stationSink();
      sinks.set(network, sink);
    }
    // Do not even build a station object once this network's share is gone;
    // keep scanning so a later network can still take its own share.
    if (sink.full) continue;
    const row = station(raw);
    if (row && sink.push(row)) rows.push(row);
  }
  const fetchedAt = isFiniteNumber(payload.fetchedAt)
    ? payload.fetchedAt
    : Date.parse(payload.fetchedAt);
  if (!isFiniteNumber(fetchedAt)) return null;
  return {
    stations: rows,
    space:
      payload.space && typeof payload.space === 'object' ? payload.space : null,
    sources: Array.isArray(payload.sources) ? payload.sources : [],
    fetchedAt,
  };
}

/**
 * Two readings this close are one station reported twice, not two sites:
 * five decimal places is about a metre, so a relay that copies its primary's
 * coordinate matches while two instruments merely sited near each other do
 * not.
 */
export const STATION_MATCH_DECIMALS = 5;

/**
 * Drop repeated stations from a concatenated snapshot, keeping the first row.
 *
 * Two kinds of repeat exist. A network can publish the same station twice (an
 * id repeat), and an aggregator republishes a station its primary network also
 * answered, at the same site (a place repeat). A place repeat only counts
 * across networks when one of them is an aggregator: two independent networks
 * may run separate instruments on one roof, and those are two readings, while
 * a relayed copy is one instrument counted twice. A network's own rows at one
 * place also stay. Callers pass the primary networks first, so the reading
 * kept is the operator's own rather than the relay's copy.
 * @param {Array<object>} rows Stations already normalized.
 * @returns {Array<object>} The rows worth showing, in their original order.
 */
export function dedupeStations(rows) {
  if (!Array.isArray(rows)) return [];
  const out = [];
  const ids = new Set();
  /** @type {Map<string, Set<string>>} Place → networks that answered there. */
  const places = new Map();
  for (const row of rows) {
    if (!row) continue;
    const id = row.id ? `${row.network}:${row.id}` : null;
    if (id && ids.has(id)) continue;
    const place = `${Number(row.lat).toFixed(
      STATION_MATCH_DECIMALS,
    )}:${Number(row.lon).toFixed(STATION_MATCH_DECIMALS)}`;
    const networks = places.get(place);
    if (
      networks &&
      [...networks].some(
        (other) =>
          other !== row.network &&
          (RADIATION_NETWORKS[other]?.aggregated ||
            RADIATION_NETWORKS[row.network]?.aggregated),
      )
    )
      continue;
    if (id) ids.add(id);
    if (networks) networks.add(row.network);
    else places.set(place, new Set([row.network]));
    out.push(row);
  }
  return out;
}

/** Stations inside a lon/lat rectangle, worst first, for the readout list. */
export function readingsInView(stations, rectangle, limit = 5) {
  if (!Array.isArray(stations) || !stations.length) return [];
  const inside = rectangle
    ? stations.filter(
        (row) =>
          row.lon >= rectangle.west &&
          row.lon <= rectangle.east &&
          row.lat >= rectangle.south &&
          row.lat <= rectangle.north,
      )
    : stations;
  return inside
    .slice()
    .sort((a, b) => b.usvh - a.usvh)
    .slice(0, Math.max(1, Math.floor(limit)));
}

/** µSv/h with enough precision to separate background from a real elevation. */
export function formatDose(usvh) {
  if (!isFiniteNumber(usvh)) return '—';
  if (usvh >= 10) return usvh.toFixed(0);
  if (usvh >= 1) return usvh.toFixed(1);
  return usvh.toFixed(3);
}

/**
 * A reading as the readout row shows it: the station, the operator that
 * measured it, and the collector when it only relays someone else's reading.
 * A native network keeps its old two-part text (station · network); an
 * aggregator's row reads station · STUK · wostrahlung.de instead of crediting
 * the aggregator alone.
 * @param {object} station
 * @returns {string}
 */
export function readingLabel(station) {
  const network = RADIATION_NETWORKS[station?.network];
  const label = network?.label || station?.network;
  const parts = [station?.name || label];
  if (station?.origin && station.origin !== label) parts.push(station.origin);
  if (parts[0] !== label) parts.push(label);
  return parts.join(' · ');
}

/** Labels kept on the globe at once: enough to read the map, few enough to see it. */
export const READING_LABEL_LIMIT = 24;
/** One label per cell of this many degrees, so a dense network never stacks. */
export const READING_LABEL_CELL_DEG = 4;

/**
 * The stations worth labelling: the strongest reading per coarse cell.
 *
 * A snapshot's stations cannot all carry a number, and the strongest few
 * hundred would all sit on the same mine if the choice were by dose alone. One
 * reading per cell — the highest in it — keeps the labels spread over the map
 * while still showing where the radiation actually is. Ties break on the
 * station id, so the same snapshot always yields the same labels.
 * @param {Array<object>} stations Visible stations.
 * @param {object} [options]
 * @param {number} [options.limit]
 * @param {number} [options.cellDeg]
 * @returns {Array<object>} At most `limit` stations, strongest first.
 */
export function selectReadingCohort(
  stations,
  { limit = READING_LABEL_LIMIT, cellDeg = READING_LABEL_CELL_DEG } = {},
) {
  if (!Array.isArray(stations) || !stations.length) return [];
  const cap = Math.max(0, Math.floor(Number(limit) || 0));
  if (!cap) return [];
  const cell = Math.max(0.5, Number(cellDeg) || READING_LABEL_CELL_DEG);
  const best = new Map();
  for (const station of stations) {
    if (!isFiniteNumber(station?.lat) || !isFiniteNumber(station?.lon))
      continue;
    if (!isFiniteNumber(station.usvh)) continue;
    const key = `${Math.floor(station.lat / cell)}:${Math.floor(station.lon / cell)}`;
    const current = best.get(key);
    if (
      !current ||
      station.usvh > current.usvh ||
      (station.usvh === current.usvh && String(station.id) < String(current.id))
    )
      best.set(key, station);
  }
  return [...best.values()]
    .sort((a, b) => b.usvh - a.usvh || String(a.id).localeCompare(String(b.id)))
    .slice(0, cap);
}
