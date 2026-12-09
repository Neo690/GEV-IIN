import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DOSE_BANDS,
  MAX_STATIONS,
  MAX_STATIONS_PER_NETWORK,
  READING_LABEL_CELL_DEG,
  READING_LABEL_LIMIT,
  SAFECAST_CPM_PER_USVH,
  capStationsPerNetwork,
  dedupeStations,
  doseBand,
  formatDose,
  selectReadingCohort,
  normalizeBfsSnapshot,
  normalizeCanadaSnapshot,
  normalizeRadiationSnapshot,
  normalizeRadmonSnapshot,
  normalizeSafecastSnapshot,
  normalizeSpaceReadings,
  normalizeUradmonitorSnapshot,
  normalizeWostrahlungSnapshot,
  WOSTRAHLUNG_FEEDS,
  readingLabel,
  readingsInView,
} from './records.js';

const feature = (lon, lat, properties) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [lon, lat] },
  properties,
});

test('dose bands cover every non-negative reading once', () => {
  assert.equal(doseBand(0).id, 'background');
  assert.equal(doseBand(0.099).id, 'background');
  assert.equal(doseBand(0.1).id, 'normal');
  assert.equal(doseBand(0.5).id, 'elevated');
  assert.equal(doseBand(12).id, 'high');
  assert.equal(doseBand(-1), null);
  assert.equal(doseBand(Number.NaN), null);
  // The top band is open-ended, so nothing valid falls outside the legend.
  assert.equal(Number.isFinite(DOSE_BANDS.at(-1).max), false);
});

test('BfS hourly values are kept in µSv/h and unplaceable rows are dropped', () => {
  const rows = normalizeBfsSnapshot({
    type: 'FeatureCollection',
    features: [
      feature(10.8, 50.09, {
        kenn: '096741303',
        name: 'Ebern',
        value: 0.123,
        end_measure: '2026-10-24T20:00:00Z',
      }),
      // No geometry: cannot be drawn.
      {
        type: 'Feature',
        geometry: null,
        properties: { kenn: 'x', value: 0.2 },
      },
      feature(200, 10, { kenn: 'bad-lon', value: 0.2 }),
      feature(10, 10, { kenn: 'negative', value: -0.1 }),
    ],
  });
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    id: '096741303',
    network: 'bfs',
    name: 'Ebern',
    lat: 50.09,
    lon: 10.8,
    usvh: 0.123,
    at: '2026-10-24T20:00:00.000Z',
  });
  assert.equal(normalizeBfsSnapshot({}, {}), null);
});

test('a decoder keeps exactly the network share and flags only overflow', () => {
  assert.ok(
    MAX_STATIONS_PER_NETWORK < MAX_STATIONS,
    'a network share must leave room in the snapshot budget for other networks',
  );
  const features = (count) =>
    Array.from({ length: count }, (_, index) =>
      feature(10 + (index % 100) / 100, 50 + (index % 80) / 100, {
        kenn: `station-${index}`,
        value: 0.1,
      }),
    );
  let truncated = false;
  const exact = normalizeBfsSnapshot(
    { features: features(MAX_STATIONS_PER_NETWORK) },
    {
      onTruncated: () => {
        truncated = true;
      },
    },
  );
  assert.equal(exact.length, MAX_STATIONS_PER_NETWORK);
  assert.equal(truncated, false, 'exactly at the cap is not truncated');

  truncated = false;
  const over = normalizeBfsSnapshot(
    { features: features(MAX_STATIONS_PER_NETWORK + 1) },
    {
      onTruncated: () => {
        truncated = true;
      },
    },
  );
  assert.equal(over.length, MAX_STATIONS_PER_NETWORK);
  assert.equal(truncated, true, 'one valid row beyond the cap is truncated');
});

test('the per-network cap helper gives every network its own share', () => {
  const rows = [
    ...Array.from({ length: 3000 }, (_, index) => ({
      id: `bfs-${index}`,
      network: 'bfs',
    })),
    ...Array.from({ length: 100 }, (_, index) => ({
      id: `safecast-${index}`,
      network: 'safecast',
    })),
  ];
  const capped = capStationsPerNetwork(rows);
  const counts = new Map();
  for (const row of capped)
    counts.set(row.network, (counts.get(row.network) || 0) + 1);
  assert.equal(counts.get('bfs'), MAX_STATIONS_PER_NETWORK);
  assert.equal(counts.get('safecast'), 100);
  assert.equal(capped.length, MAX_STATIONS_PER_NETWORK + 100);

  const small = capStationsPerNetwork(rows, 3);
  assert.equal(small.filter((row) => row.network === 'bfs').length, 3);
  assert.equal(small.filter((row) => row.network === 'safecast').length, 3);
  assert.equal(small.length, 6);
});

test('Health Canada nSv/h readings become µSv/h', () => {
  const rows = normalizeCanadaSnapshot({
    features: [
      feature(-79.061, 43.817, {
        OBJECTID: 5249,
        location_name: '1000_10_43.8173_-79.0614',
        latest_value_nSvHr: 29,
        time: 1792872900000,
      }),
    ],
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].usvh, 0.029);
  assert.equal(rows[0].network, 'canada');
  assert.equal(rows[0].at, new Date(1792872900000).toISOString());
});

test('Safecast counts are converted and old volunteer rows are excluded', () => {
  const now = Date.parse('2026-10-24T21:00:00Z');
  const rows = normalizeSafecastSnapshot(
    [
      {
        id: 1,
        value: SAFECAST_CPM_PER_USVH,
        unit: 'cpm',
        latitude: 48.85,
        longitude: 2.35,
        captured_at: '2026-10-24T20:00:00Z',
      },
      {
        id: 2,
        value: 30,
        unit: 'cpm',
        latitude: 35.6,
        longitude: 139.7,
        captured_at: '2022-03-18T08:36:20Z',
      },
      {
        id: 3,
        value: 0.2,
        unit: 'µSv/h',
        latitude: 51.5,
        longitude: -0.12,
        captured_at: '2026-10-24T20:30:00Z',
      },
    ],
    { now },
  );
  assert.deepEqual(
    rows.map((row) => row.id),
    ['1', '3'],
  );
  assert.equal(rows[0].usvh, 1);
  assert.equal(rows[0].estimated, true, 'a cpm-derived dose is an estimate');
  assert.equal(rows[1].usvh, 0.2);
  assert.equal(rows[1].estimated, undefined);
});

/** The combined-list shape: one array of parallel columns per station. */
const radmonSnapshot = ({
  users,
  names,
  cpms,
  statuses,
  lats,
  lons,
  factors,
  at,
}) =>
  structuredClone([
    users,
    names,
    [],
    [],
    [],
    [],
    [],
    cpms,
    statuses,
    users.map((_, index) => index),
    lats,
    lons,
    users.length,
    factors,
    at,
  ]);

test('the remaining decoders honor the network share', () => {
  const now = Date.parse('2026-10-24T21:00:00Z');
  const cases = [
    [
      'canada',
      normalizeCanadaSnapshot,
      (count) => ({
        features: Array.from({ length: count }, (_, index) =>
          feature(10 + (index % 100) / 100, 50 + (index % 80) / 100, {
            OBJECTID: 7000 + index,
            location_name: `Canada station ${index}`,
            latest_value_nSvHr: 29,
            time: 1792872900000,
          }),
        ),
      }),
    ],
    [
      'radmon',
      normalizeRadmonSnapshot,
      (count) =>
        radmonSnapshot({
          users: Array.from({ length: count }, (_, index) => `radmon-${index}`),
          names: Array.from({ length: count }, (_, index) => `Radmon ${index}`),
          cpms: Array.from({ length: count }, () => '20.4'),
          statuses: Array.from({ length: count }, () => '0'),
          lats: Array.from({ length: count }, () => '40.3783'),
          lons: Array.from({ length: count }, () => '-3.53188'),
          factors: Array.from({ length: count }, () => '0.0057'),
          at: 1792876968,
        }),
    ],
    [
      'safecast',
      normalizeSafecastSnapshot,
      (count) =>
        Array.from({ length: count }, (_, index) => ({
          id: 100000 + index,
          value: 334,
          unit: 'cpm',
          latitude: 40 + (index % 80) / 1000,
          longitude: 5 + (index % 100) / 1000,
          captured_at: '2026-10-24T20:00:00Z',
        })),
    ],
    [
      'uradmonitor',
      normalizeUradmonitorSnapshot,
      (count) =>
        Array.from({ length: count }, (_, index) => ({
          id: `unit-${index}`,
          status: 1,
          last_cpm: 20,
          factor: 0.01,
          timelast: now / 1000 - 600,
          latitude: 48.85 + (index % 100) / 1000,
          longitude: 2.35,
          city: 'Paris',
          country: 'FR',
        })),
    ],
    [
      'wostrahlung',
      (payload, options) =>
        normalizeWostrahlungSnapshot(payload, options.now, options),
      (count) => ({
        unit: 'µSv/h',
        stations: Array.from({ length: count }, (_, index) => ({
          id: `WO-${index}`,
          name: `Wostrahlung ${index}`,
          cc: 'FI',
          src: 'fi',
          lat: 60 + (index % 80) / 1000,
          lon: 24,
          v: 0.05,
          ts: '2026-10-24T20:00:00Z',
        })),
      }),
    ],
  ];
  for (const [name, normalize, payload] of cases) {
    for (const limit of [3, MAX_STATIONS_PER_NETWORK]) {
      for (const count of [limit, limit + 1]) {
        let truncated = false;
        const rows = normalize(payload(count), {
          now,
          maxStations: limit,
          onTruncated: () => {
            truncated = true;
          },
        });
        assert.equal(rows.length, limit, `${name}: ${limit}/${count}`);
        assert.equal(
          truncated,
          count > limit,
          `${name}: truncation at ${limit}/${count}`,
        );
      }
    }
  }
});

test('radmon station counts become µSv/h with their own factor', () => {
  const rows = normalizeRadmonSnapshot(
    radmonSnapshot({
      users: ['4Hz', 'dormant-one', 'experiment-one', 'no-factor'],
      names: ['Rivas-Vaciamadrid', 'Offline', 'Experiment', 'NoFactor'],
      cpms: ['20.4', '10', '900', '12'],
      statuses: ['0', '1', '2', '0'],
      lats: ['40.3783', '40', '41', '42'],
      lons: ['-3.53188', '-3', '-4', '-5'],
      factors: ['0.0057', '0.0057', '0.0057', '0'],
      at: 1792876968,
    }),
  );
  assert.deepEqual(
    rows.map((row) => row.id),
    ['4Hz'],
    'dormant, experiment-mode and unusable rows are not background readings',
  );
  assert.equal(rows[0].network, 'radmon');
  assert.equal(rows[0].name, 'Rivas-Vaciamadrid');
  assert.equal(rows[0].usvh, 20.4 * 0.0057);
  assert.equal(rows[0].at, new Date(1792876968000).toISOString());
  assert.equal(rows[0].estimated, true, 'a count-derived dose is an estimate');
  assert.equal(normalizeRadmonSnapshot({ stations: [] }), null);
  assert.equal(normalizeRadmonSnapshot([]), null);
});

test('uRADMonitor units are read only while online, fresh and placeable', () => {
  const now = Date.parse('2026-10-24T21:00:00Z');
  const unit = (overrides = {}) => ({
    id: '82000466',
    status: 1,
    last_cpm: 20,
    factor: 0.01,
    timelast: now / 1000 - 600,
    latitude: 48.85,
    longitude: 2.35,
    city: 'Paris',
    country: 'FR',
    ...overrides,
  });
  const rows = normalizeUradmonitorSnapshot(
    [
      unit(),
      // The unit stopped uploading: status is null.
      unit({ id: 'offline', status: null }),
      // Fresh unit whose count rate has not arrived yet.
      unit({ id: 'no-counts', last_cpm: null, last_cpm2: null }),
      // Second tube reports when the first one does not.
      unit({ id: 'two-tubes', last_cpm: null, last_cpm2: 40 }),
      // Last upload is older than the freshness window.
      unit({ id: 'stale', timelast: now / 1000 - 7 * 3600 }),
      // A factor that cannot be a cpm-to-µSv/h conversion.
      unit({ id: 'bad-factor', factor: 4 }),
      unit({ id: 'unplaced', latitude: null }),
    ],
    { now },
  );
  assert.deepEqual(
    rows.map((row) => row.id),
    ['82000466', 'two-tubes'],
  );
  assert.equal(rows[0].network, 'uradmonitor');
  assert.equal(rows[0].name, 'Paris, FR');
  assert.equal(rows[0].usvh, 0.2);
  assert.equal(rows[0].estimated, true, 'a cpm-derived dose is an estimate');
  assert.equal(rows[1].usvh, 0.4);
  assert.equal(normalizeUradmonitorSnapshot([]).length, 0);
  assert.equal(normalizeUradmonitorSnapshot({ error: 'no' }), null);
});

test('Wostrahlung rows keep their upstream and refuse an unknown unit', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  const rows = normalizeWostrahlungSnapshot(
    {
      unit: 'µSv/h',
      stations: [
        {
          id: 'FI-1',
          name: 'Helsinki Töölö',
          cc: 'FI',
          src: 'fi',
          lat: 60.1721,
          lon: 24.9322,
          v: 0.108,
          ts: '2026-12-08T11:20:00Z',
        },
        // The US feed omits `src`; the country code still names the operator.
        {
          id: 'US-1',
          name: 'Anchorage, AK',
          cc: 'US',
          lat: 61.2163,
          lon: -149.8949,
          v: 0.033,
          ts: '2026-12-08T08:33:00Z',
        },
        // The same station repeated inside one feed.
        {
          id: 'FI-1',
          name: 'Helsinki duplicate',
          cc: 'FI',
          src: 'fi',
          lat: 60.1721,
          lon: 24.9322,
          v: 9,
          ts: '2026-12-08T11:20:00Z',
        },
        {
          id: 'XX-1',
          name: 'Unknown network',
          cc: 'XX',
          lat: 1,
          lon: 2,
          v: 0.2,
          ts: '2026-12-08T11:20:00Z',
        },
        { id: 'unplaced', lat: null, lon: 2, v: 0.2 },
        { id: 'negative', lat: 1, lon: 2, v: -1 },
        // A monitor that stopped reporting two days ago is not current.
        {
          id: 'stale',
          name: 'Stale',
          cc: 'FI',
          src: 'fi',
          lat: 3,
          lon: 3,
          v: 0.2,
          ts: '2026-12-06T00:00:00Z',
        },
      ],
    },
    now,
  );
  assert.deepEqual(
    rows.map((row) => row.id),
    ['FI-1', 'US-1', 'XX-1'],
  );
  assert.equal(rows[0].network, 'wostrahlung');
  assert.equal(rows[0].origin, 'STUK');
  assert.equal(rows[0].usvh, 0.108);
  assert.equal(rows[0].at, '2026-12-08T11:20:00.000Z');
  assert.equal(rows[1].origin, 'EPA RadNet');
  assert.equal(rows[2].origin, 'XX', 'an unmapped code is still named');

  // nSv/h is converted rather than drawn a thousand times too high.
  const nano = normalizeWostrahlungSnapshot(
    {
      unit: 'nSv/h',
      stations: [
        {
          id: 'SE-1',
          cc: 'SE',
          lat: 59.3,
          lon: 18.1,
          v: 120,
          ts: '2026-12-08T11:20:00Z',
        },
      ],
    },
    now,
  );
  assert.equal(nano[0].usvh, 0.12);
  assert.equal(nano[0].origin, 'SSM');

  // An unrecognised unit is refused instead of guessed.
  assert.equal(
    normalizeWostrahlungSnapshot({ unit: 'cpm', stations: [] }),
    null,
  );
  assert.equal(normalizeWostrahlungSnapshot({ stations: [] }).length, 0);
  assert.equal(normalizeWostrahlungSnapshot({ unit: 'µSv/h' }), null);
  assert.equal(normalizeWostrahlungSnapshot(null), null);
});

test('Wostrahlung reads the EU and US feeds with their own caps', () => {
  assert.deepEqual(
    WOSTRAHLUNG_FEEDS.map((feed) => [
      feed.id,
      new URL(feed.url).pathname,
      feed.limit,
    ]),
    [
      ['eu', '/api/eu', 1400],
      ['us', '/api/us', 200],
    ],
  );
});

test('a station republished by an aggregator is kept once, from its primary', () => {
  const rows = [
    { id: 'a', network: 'bfs', lat: 50.0, lon: 10.0, usvh: 0.1 },
    // The same id twice in one network.
    { id: 'a', network: 'bfs', lat: 50.0, lon: 10.0, usvh: 9 },
    // A relayed copy of the same site.
    { id: 'WO-1', network: 'wostrahlung', lat: 50.0, lon: 10.0, usvh: 0.2 },
    // Two detectors on one roof of one network are two stations.
    { id: 'b', network: 'bfs', lat: 51.0, lon: 11.0, usvh: 0.1 },
    { id: 'c', network: 'bfs', lat: 51.0, lon: 11.0, usvh: 0.12 },
    { id: 'd', network: 'wostrahlung', lat: 52.0, lon: 12.0, usvh: 0.2 },
    // Two independent networks at one site are two instruments, not a repeat.
    { id: 'u1', network: 'uradmonitor', lat: 53.0, lon: 13.0, usvh: 0.1 },
    { id: 'sf1', network: 'safecast', lat: 53.0, lon: 13.0, usvh: 0.2 },
    // Two metres from the BfS site: a different instrument, not a relay.
    { id: 'WO-2', network: 'wostrahlung', lat: 50.00002, lon: 10.0, usvh: 0.2 },
  ];
  const kept = dedupeStations(rows);
  assert.deepEqual(
    kept.map((row) => `${row.network}:${row.id}`),
    [
      'bfs:a',
      'bfs:b',
      'bfs:c',
      'wostrahlung:d',
      'uradmonitor:u1',
      'safecast:sf1',
      'wostrahlung:WO-2',
    ],
  );
  assert.equal(kept[0].usvh, 0.1, 'the primary network reading wins');
  assert.deepEqual(dedupeStations(null), []);
});

test('space radiation takes the newest ≥10 MeV flux and Kp, and bands them', () => {
  const calm = normalizeSpaceReadings({
    protons: [
      { time_tag: '2026-10-24T20:00:00Z', flux: 0.4, energy: '>=10 MeV' },
      { time_tag: '2026-10-24T20:00:00Z', flux: 99, energy: '>=1 MeV' },
    ],
    kp: [{ time_tag: '2026-10-24T20:00:00', kp_index: 2 }],
  });
  assert.equal(calm.protonFlux, 0.4, 'only the ≥10 MeV channel is read');
  assert.equal(calm.kp, 2);
  assert.equal(calm.band, 'calm');

  const storm = normalizeSpaceReadings({
    protons: [
      { time_tag: '2026-10-24T20:00:00Z', flux: 25, energy: '>=10 MeV' },
    ],
    kp: [{ time_tag: '2026-10-24T20:00:00', kp_index: 3 }],
  });
  assert.equal(storm.band, 'storm');

  const kpStorm = normalizeSpaceReadings({
    protons: [
      { time_tag: '2026-10-24T20:00:00Z', flux: 0.2, energy: '>=10 MeV' },
    ],
    kp: [{ time_tag: '2026-10-24T20:05:00', kp_index: 5 }],
  });
  assert.equal(kpStorm.band, 'storm');
  assert.equal(normalizeSpaceReadings({}), null);
});

test('a server snapshot keeps known networks only and rejects undated answers', () => {
  const snapshot = normalizeRadiationSnapshot({
    fetchedAt: 1792900000000,
    stations: [
      { id: 'a', network: 'bfs', name: 'Ebern', lat: 50, lon: 10, usvh: 0.1 },
      {
        id: 'w1',
        network: 'wostrahlung',
        name: 'Helsinki',
        origin: 'STUK',
        lat: 60.17,
        lon: 24.93,
        usvh: 0.108,
      },
      { id: 'b', network: 'unknown-network', lat: 50, lon: 10, usvh: 0.1 },
      { id: 'c', network: 'canada', lat: 120, lon: 10, usvh: 0.1 },
    ],
    space: { band: 'calm' },
    sources: [{ id: 'bfs', ok: true, count: 1 }],
  });
  assert.deepEqual(
    snapshot.stations.map((row) => row.id),
    ['a', 'w1'],
  );
  assert.equal(
    snapshot.stations[1].origin,
    'STUK',
    'the upstream credit survives the client validator',
  );
  assert.equal(snapshot.fetchedAt, 1792900000000);
  assert.equal(snapshot.space.band, 'calm');
  assert.equal(normalizeRadiationSnapshot({ stations: [] }), null);
});

test('the client snapshot applies each network share before the global budget', () => {
  const stations = [
    ...Array.from({ length: 5000 }, (_, index) => ({
      id: `bfs-${index}`,
      network: 'bfs',
      lat: 50,
      lon: 10,
      usvh: 0.1,
    })),
    ...Array.from({ length: 100 }, (_, index) => ({
      id: `safecast-${index}`,
      network: 'safecast',
      lat: 40,
      lon: 5,
      usvh: 0.2,
    })),
  ];
  const snapshot = normalizeRadiationSnapshot({ fetchedAt: 1, stations });
  const counts = new Map();
  for (const row of snapshot.stations)
    counts.set(row.network, (counts.get(row.network) || 0) + 1);
  assert.equal(counts.get('bfs'), MAX_STATIONS_PER_NETWORK);
  assert.equal(counts.get('safecast'), 100, 'the other network keeps its rows');
  assert.equal(snapshot.stations.length, MAX_STATIONS_PER_NETWORK + 100);
});

test('the in-view list is worst-first, bounded, and clipped to the camera', () => {
  const rows = [
    { id: '1', lon: 10, lat: 50, usvh: 0.1 },
    { id: '2', lon: 10.1, lat: 50.1, usvh: 2.4 },
    { id: '3', lon: 10.2, lat: 50.2, usvh: 0.4 },
    { id: '4', lon: 100, lat: 10, usvh: 9 },
  ];
  const inView = readingsInView(
    rows,
    { west: 9, south: 49, east: 11, north: 51 },
    2,
  );
  assert.deepEqual(
    inView.map((row) => row.id),
    ['2', '3'],
  );
  assert.equal(readingsInView(rows, null, 10).length, 4);
});

test('the readout names the upstream behind an aggregated reading', () => {
  assert.equal(
    readingLabel({ network: 'bfs', name: 'Ebern' }),
    'Ebern · BfS ODL',
    'a native network keeps its two-part text',
  );
  assert.equal(
    readingLabel({ network: 'wostrahlung', name: 'Helsinki', origin: 'STUK' }),
    'Helsinki · STUK · wostrahlung.de',
  );
  assert.equal(
    readingLabel({ network: 'wostrahlung', name: '', origin: 'STUK' }),
    'wostrahlung.de · STUK',
  );
  assert.equal(
    readingLabel({ network: 'wostrahlung', name: '' }),
    'wostrahlung.de',
  );
});

test('dose text is precise enough to separate background from an elevation', () => {
  assert.equal(formatDose(0.1234), '0.123');
  assert.equal(formatDose(1.26), '1.3');
  assert.equal(formatDose(12.4), '12');
  assert.equal(formatDose(null), '—');
});

test('labels keep the strongest reading per cell, never a stack on one mine', () => {
  const rows = [
    // Three stations inside one 4° cell: only the strongest is labelled.
    { id: 'a', lon: 10.1, lat: 50.1, usvh: 0.1 },
    { id: 'b', lon: 11.2, lat: 50.8, usvh: 2.4 },
    { id: 'c', lon: 10.4, lat: 51.9, usvh: 1.1 },
    // Another cell, far away.
    { id: 'd', lon: -70, lat: 10, usvh: 0.2 },
    { id: 'e', lon: -69, lat: 11, usvh: 0.15 },
    // No usable position or value: never labelled.
    { id: 'f', lon: null, lat: 50, usvh: 9 },
    { id: 'g', lon: 10, lat: 50, usvh: null },
  ];
  const cohort = selectReadingCohort(rows);
  assert.deepEqual(
    cohort.map((row) => row.id),
    ['b', 'd'],
    'one per cell, strongest first',
  );
  assert.equal(selectReadingCohort(rows, { limit: 1 }).length, 1);
  assert.deepEqual(selectReadingCohort(rows, { limit: 0 }), []);
  assert.deepEqual(selectReadingCohort([]), []);
  assert.equal(READING_LABEL_LIMIT, 24);
  assert.equal(READING_LABEL_CELL_DEG, 4);
  // A tie inside a cell resolves on the id, so two snapshots agree.
  const tied = [
    { id: 'y', lon: 1, lat: 1, usvh: 1 },
    { id: 'x', lon: 2, lat: 2, usvh: 1 },
  ];
  assert.equal(selectReadingCohort(tied)[0].id, 'x');
});
