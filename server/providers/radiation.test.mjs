import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { radiationProxy } from './radiation.js';
import {
  MAX_STATIONS,
  MAX_STATIONS_PER_NETWORK,
} from '../../src/layers/radiation/records.js';

const BFS = (count = 2) => ({
  type: 'FeatureCollection',
  features: Array.from({ length: count }, (_, index) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [10 + index / 100, 50] },
    properties: {
      kenn: `bfs-${index}`,
      name: `Station ${index}`,
      value: 0.1 + index / 1000,
      end_measure: '2026-10-24T20:00:00Z',
    },
  })),
});

const CANADA = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [-79.06, 43.81] },
      properties: {
        OBJECTID: 5249,
        location_name: '1000_10_43.8173_-79.0614',
        latest_value_nSvHr: 29,
        time: 1792872900000,
      },
    },
  ],
};

const CANADA_MANY = (count) => ({
  type: 'FeatureCollection',
  features: Array.from({ length: count }, (_, index) => ({
    type: 'Feature',
    geometry: {
      type: 'Point',
      coordinates: [-79 - index / 10_000, 43 + index / 10_000],
    },
    properties: {
      OBJECTID: 6000 + index,
      location_name: `Canada station ${index}`,
      latest_value_nSvHr: 29,
      time: 1792872900000,
    },
  })),
});

const SAFECAST = [
  {
    id: 7,
    value: 334,
    unit: 'cpm',
    latitude: 48.85,
    longitude: 2.35,
    captured_at: '2026-10-24T20:00:00Z',
  },
];

/** wostrahlung.de EU feed: national networks, already in µSv/h. */
const WOSTRAHLUNG_EU = {
  unit: 'µSv/h',
  updated: '2026-10-24T20:50:00Z',
  stations: [
    {
      id: 'FI-1',
      name: 'Helsinki Töölö',
      cc: 'FI',
      src: 'fi',
      lat: 60.1721,
      lon: 24.9322,
      v: 0.108,
      ts: '2026-10-24T20:20:00Z',
    },
    {
      id: 'BE-1',
      name: 'Tihange',
      cc: 'BE',
      src: 'be',
      lat: 50.53,
      lon: 5.27,
      v: 0.34,
      ts: '2026-10-24T20:20:00Z',
    },
  ],
};

/** The US feed carries no per-row `src`; its country code names EPA RadNet. */
const WOSTRAHLUNG_US = {
  unit: 'µSv/h',
  updated: '2026-10-24T20:50:00Z',
  stations: [
    {
      id: 'US-AK-ANCHORAGE',
      name: 'Anchorage, AK',
      cc: 'US',
      lat: 61.2163,
      lon: -149.8949,
      v: 0.033,
      ts: '2026-10-24T20:33:00Z',
    },
  ],
};

/** radmon.org's combined list: parallel columns, one entry per station. */
const RADMON = [
  ['alpha', 'bravo'],
  ['Rivas-Vaciamadrid', 'Haifa'],
  [],
  [],
  [],
  [],
  [],
  ['20.4', '17'],
  ['0', '0'],
  [0, 1],
  ['40.3783', '32.7936'],
  ['-3.53188', '35.0057'],
  2,
  ['0.0057', '0.0057'],
  1792876968,
];

/** uRADMonitor `GET /api/v1/devices`: the units one account may read. */
const URADMONITOR = [
  {
    id: '82000466',
    status: 1,
    last_cpm: 20,
    factor: 0.01,
    timelast: Math.round(Date.parse('2026-10-24T20:40:00Z') / 1000),
    latitude: 48.85,
    longitude: 2.35,
    city: 'Paris',
    country: 'FR',
  },
];

const PROTONS = [
  { time_tag: '2026-10-24T20:30:00Z', flux: 0.5, energy: '>=10 MeV' },
];
const KP = [{ time_tag: '2026-10-24T20:30:00', kp_index: 2 }];

const json = (value, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });

/** Route the network and space feeds by URL; unmatched hosts fail loudly. */
function routing(overrides = {}) {
  const calls = [];
  const sent = [];
  const fetchImpl = async (url, init) => {
    calls.push(String(url));
    sent.push(init?.headers || {});
    const href = String(url);
    if (href.includes('imis.bfs.de'))
      return overrides.bfs ? overrides.bfs() : json(BFS());
    if (href.includes('maps-cartes.services.geo.ca'))
      return overrides.canada ? overrides.canada() : json(CANADA);
    if (href.includes('api.safecast.org'))
      return overrides.safecast ? overrides.safecast() : json(SAFECAST);
    if (href.includes('wostrahlung.de/api/eu'))
      return overrides.wostrahlungEu
        ? overrides.wostrahlungEu()
        : json(WOSTRAHLUNG_EU);
    if (href.includes('wostrahlung.de/api/us'))
      return overrides.wostrahlungUs
        ? overrides.wostrahlungUs()
        : json(WOSTRAHLUNG_US);
    if (href.includes('radmon.org'))
      return overrides.radmon ? overrides.radmon() : json(RADMON);
    if (href.includes('data.uradmonitor.com'))
      return overrides.uradmonitor
        ? overrides.uradmonitor()
        : json(URADMONITOR);
    if (href.includes('integral-protons')) return json(PROTONS);
    if (href.includes('planetary_k_index')) return json(KP);
    throw new Error(`unexpected upstream ${href}`);
  };
  return { fetchImpl, calls, sent };
}

/** Stand-in for the middleware's (req, res). */
function call(plugin, { url = '/', method = 'GET' } = {}) {
  const res = new EventEmitter();
  res.destroyed = false;
  res.headers = {};
  res.writeHead = (status, headers) => {
    res.status = status;
    res.headers = { ...headers };
    return res;
  };
  res.end = (body) => {
    res.body = body;
    res.emit('done', body);
  };
  const req = {
    method,
    url,
    socket: { remoteAddress: '127.0.0.1' },
    headers: {},
  };
  const done = new Promise((resolve) => res.once('done', resolve));
  return plugin.__handler(req, res).then(async () => {
    await done;
    return {
      status: res.status,
      headers: res.headers,
      body: JSON.parse(res.body),
    };
  });
}

function plugin(options = {}) {
  const created = radiationProxy({
    perMinute: 0,
    // Never inherit the developer's real keys: the snapshot must be
    // reproducible whether or not they are exported in the shell.
    uradmonitorId: null,
    uradmonitorHash: null,
    ...options,
  });
  let handler = null;
  created.configureServer({
    middlewares: { use: (_path, fn) => (handler = fn) },
  });
  return { ...created, __handler: handler };
}

test('one snapshot carries every keyless network and the space readings', async () => {
  const { fetchImpl, calls } = routing();
  const p = plugin({
    fetchImpl,
    now: () => Date.parse('2026-10-24T21:00:00Z'),
  });
  const answer = await call(p);

  assert.equal(answer.status, 200);
  assert.equal(
    answer.body.stations.length,
    9,
    '2 BfS + 1 Canada + 1 Safecast + 2 radmon + 2 EU + 1 US',
  );
  const byNetwork = (id) =>
    answer.body.stations.filter((row) => row.network === id);
  assert.equal(byNetwork('bfs').length, 2);
  assert.equal(byNetwork('canada')[0].usvh, 0.029);
  assert.equal(byNetwork('safecast')[0].usvh, 1);
  assert.equal(byNetwork('radmon').length, 2);
  assert.equal(byNetwork('radmon')[0].usvh, 20.4 * 0.0057);
  assert.equal(byNetwork('wostrahlung').length, 3);
  assert.equal(byNetwork('wostrahlung')[0].origin, 'STUK');
  assert.equal(byNetwork('wostrahlung')[2].origin, 'EPA RadNet');
  assert.deepEqual(
    answer.body.sources.map((source) => [source.id, source.ok, source.count]),
    [
      ['bfs', true, 2],
      ['canada', true, 1],
      ['safecast', true, 1],
      ['radmon', true, 2],
      ['wostrahlung', true, 3],
    ],
  );
  assert.equal(answer.body.space.kp, 2);
  assert.equal(answer.body.space.band, 'calm');
  assert.equal(calls.length, 8, 'six network feeds plus two space feeds');
  assert.equal(answer.headers['Cache-Control'], 'no-store');
});

test('uRADMonitor joins the snapshot only when its keys are configured', async () => {
  const now = () => Date.parse('2026-10-24T21:00:00Z');
  const anonymous = routing();
  const withoutKeys = plugin({ fetchImpl: anonymous.fetchImpl, now });
  await call(withoutKeys);
  assert.equal(
    anonymous.calls.some((url) => url.includes('data.uradmonitor.com')),
    false,
    'no keys means no request, not a failed one',
  );

  const keyed = routing();
  const p = plugin({
    fetchImpl: keyed.fetchImpl,
    now,
    uradmonitorId: '11175',
    uradmonitorHash: 'test-hash',
  });
  const answer = await call(p);

  assert.equal(answer.status, 200);
  const unit = answer.body.stations.filter(
    (row) => row.network === 'uradmonitor',
  );
  assert.equal(unit.length, 1);
  assert.equal(unit[0].usvh, 0.2);
  assert.equal(unit[0].name, 'Paris, FR');
  const index = keyed.calls.findIndex((url) =>
    url.includes('data.uradmonitor.com'),
  );
  assert.ok(index >= 0, 'the network is queried once its keys exist');
  assert.equal(keyed.sent[index]['X-User-id'], '11175');
  assert.equal(keyed.sent[index]['X-User-hash'], 'test-hash');
  assert.deepEqual(
    answer.body.sources.map((source) => [source.id, source.ok, source.count]),
    [
      ['bfs', true, 2],
      ['canada', true, 1],
      ['safecast', true, 1],
      ['radmon', true, 2],
      ['uradmonitor', true, 1],
      ['wostrahlung', true, 3],
    ],
  );
});

test('a failing network degrades the answer instead of emptying the layer', async () => {
  const { fetchImpl } = routing({
    bfs: () => json({ message: 'pool error' }, 500),
  });
  const p = plugin({
    fetchImpl,
    now: () => Date.parse('2026-10-24T21:00:00Z'),
  });
  const answer = await call(p);

  assert.equal(answer.status, 200);
  assert.equal(answer.body.stations.length, 7, 'the other networks still draw');
  const bfs = answer.body.sources.find((source) => source.id === 'bfs');
  assert.equal(bfs.ok, false);
  assert.equal(bfs.error, 'upstream_unavailable');
  assert.equal(answer.headers['X-Data-Degraded'], 'true');
});

test('the snapshot is reused within its window and refreshed after it', async () => {
  const { fetchImpl, calls } = routing();
  let clock = Date.parse('2026-10-24T21:00:00Z');
  const p = plugin({ fetchImpl, now: () => clock, cacheMs: 60_000 });

  await call(p);
  const afterFirst = calls.length;
  await call(p);
  assert.equal(
    calls.length,
    afterFirst,
    'a second request reads no upstream again',
  );

  clock += 61_000;
  await call(p);
  assert.ok(
    calls.length > afterFirst,
    'once the window passes, the feeds are read again',
  );
});

test('one Wostrahlung feed failing keeps the other and marks the network partial', async () => {
  const { fetchImpl } = routing({
    wostrahlungUs: () => json({ message: 'upstream down' }, 502),
  });
  const p = plugin({
    fetchImpl,
    now: () => Date.parse('2026-10-24T21:00:00Z'),
  });
  const answer = await call(p);

  assert.equal(answer.status, 200);
  const rows = answer.body.stations.filter(
    (row) => row.network === 'wostrahlung',
  );
  assert.deepEqual(
    rows.map((row) => row.id),
    ['FI-1', 'BE-1'],
  );
  const source = answer.body.sources.find(
    (entry) => entry.id === 'wostrahlung',
  );
  assert.equal(source.ok, true, 'the network answered, in part');
  assert.equal(source.partial, true);
  assert.equal(source.count, 2);
  assert.equal(answer.headers['X-Data-Degraded'], 'true');

  // The second request is served from the cache: the availability signal must
  // survive it, or the layer loses "Partial coverage" a minute later.
  const cached = await call(p);
  const cachedSource = cached.body.sources.find(
    (entry) => entry.id === 'wostrahlung',
  );
  assert.equal(cachedSource.partial, true);
  assert.equal(cached.headers['X-Data-Degraded'], 'true');
});

test('Wostrahlung reports unavailable only when both feeds fail', async () => {
  const down = () => json({ message: 'upstream down' }, 503);
  const { fetchImpl } = routing({
    wostrahlungEu: down,
    wostrahlungUs: down,
  });
  const p = plugin({
    fetchImpl,
    now: () => Date.parse('2026-10-24T21:00:00Z'),
  });
  const answer = await call(p);

  assert.equal(answer.status, 200);
  assert.equal(
    answer.body.stations.length,
    6,
    'the native networks still draw',
  );
  const source = answer.body.sources.find(
    (entry) => entry.id === 'wostrahlung',
  );
  assert.equal(source.ok, false);
  assert.equal(source.error, 'upstream_unavailable');
  assert.equal(source.count, 0);
});

test('a Wostrahlung feed cannot exceed its station quota', async () => {
  const many = {
    unit: 'µSv/h',
    stations: Array.from({ length: 205 }, (_, index) => ({
      id: `US-${index}`,
      name: `Station ${index}`,
      cc: 'US',
      lat: 30 + index / 1000,
      lon: -100,
      v: 0.05,
      ts: '2026-10-24T20:00:00Z',
    })),
  };
  const { fetchImpl } = routing({ wostrahlungUs: () => json(many) });
  const p = plugin({
    fetchImpl,
    now: () => Date.parse('2026-10-24T21:00:00Z'),
  });
  const answer = await call(p);

  const rows = answer.body.stations.filter(
    (row) => row.network === 'wostrahlung',
  );
  assert.equal(rows.length, 202, 'US capped at 200, EU intact');
  const source = answer.body.sources.find(
    (entry) => entry.id === 'wostrahlung',
  );
  assert.equal(source.count, 202);
  assert.equal(source.truncated, true, 'the cap is observable, not silent');

  const cached = await call(p);
  assert.equal(
    cached.body.sources.find((entry) => entry.id === 'wostrahlung').truncated,
    true,
    'the cap survives the snapshot cache',
  );
});

test('the EU Wostrahlung feed cannot exceed its station quota', async () => {
  const many = {
    unit: 'µSv/h',
    stations: Array.from({ length: 1401 }, (_, index) => ({
      id: `FI-${index}`,
      name: `Station ${index}`,
      cc: 'FI',
      src: 'fi',
      lat: 60 + index / 1000,
      lon: 24,
      v: 0.05,
      ts: '2026-10-24T20:00:00Z',
    })),
  };
  const { fetchImpl } = routing({
    wostrahlungEu: () => json(many),
    wostrahlungUs: () => json({ unit: 'µSv/h', stations: [] }),
  });
  const p = plugin({
    fetchImpl,
    now: () => Date.parse('2026-10-24T21:00:00Z'),
  });
  const answer = await call(p);

  const rows = answer.body.stations.filter(
    (row) => row.network === 'wostrahlung',
  );
  assert.equal(rows.length, 1400, 'EU capped at 1400');
  assert.equal(rows[0].origin, 'STUK');
  const source = answer.body.sources.find(
    (entry) => entry.id === 'wostrahlung',
  );
  assert.equal(source.count, 1400);
  assert.equal(source.truncated, true, 'the EU cap is observable');
});

test('one network cannot spend the whole snapshot budget', async () => {
  const { fetchImpl } = routing({
    bfs: () => json(BFS(4000)),
    safecast: () =>
      json(
        Array.from({ length: 1500 }, (_, index) => ({
          id: 100000 + index,
          value: 334,
          unit: 'cpm',
          latitude: 40 + index / 1000,
          longitude: 5,
          captured_at: '2026-10-24T20:00:00Z',
        })),
      ),
  });
  const p = plugin({
    fetchImpl,
    now: () => Date.parse('2026-10-24T21:00:00Z'),
  });
  const answer = await call(p);

  const byId = (id) => answer.body.sources.find((entry) => entry.id === id);
  assert.equal(
    answer.body.stations.length,
    MAX_STATIONS_PER_NETWORK + 1 + 1500 + 2 + 3,
    'the other networks keep their rows',
  );
  assert.equal(byId('bfs').count, MAX_STATIONS_PER_NETWORK);
  assert.equal(byId('bfs').truncated, true, 'the large network is capped');
  assert.equal(byId('canada').count, 1);
  assert.equal(byId('safecast').count, 1500);
  assert.equal(byId('safecast').truncated, undefined);
  assert.equal(byId('radmon').count, 2);
  assert.equal(byId('wostrahlung').count, 3);

  const cached = await call(p);
  assert.equal(
    cached.body.sources.find((entry) => entry.id === 'bfs').truncated,
    true,
    'the per-network cap survives the snapshot cache',
  );
});

test('a network at exactly its share is not marked truncated', async () => {
  const { fetchImpl } = routing({
    bfs: () => json(BFS(MAX_STATIONS_PER_NETWORK)),
  });
  const p = plugin({
    fetchImpl,
    now: () => Date.parse('2026-10-24T21:00:00Z'),
  });
  const answer = await call(p);
  const bfs = answer.body.sources.find((entry) => entry.id === 'bfs');
  assert.equal(bfs.count, MAX_STATIONS_PER_NETWORK);
  assert.equal(
    bfs.truncated,
    undefined,
    'exactly the network share leaves no row behind',
  );
});

test('the snapshot budget still caps the merged networks', async () => {
  const { fetchImpl } = routing({
    bfs: () => json(BFS(4000)),
    canada: () => json(CANADA_MANY(2000)),
    safecast: () =>
      json(
        Array.from({ length: 1500 }, (_, index) => ({
          id: 100000 + index,
          value: 334,
          unit: 'cpm',
          latitude: 40 + index / 1000,
          longitude: 5,
          captured_at: '2026-10-24T20:00:00Z',
        })),
      ),
  });
  const p = plugin({
    fetchImpl,
    now: () => Date.parse('2026-10-24T21:00:00Z'),
  });
  const answer = await call(p);

  const byId = (id) => answer.body.sources.find((entry) => entry.id === id);
  assert.equal(answer.body.stations.length, MAX_STATIONS);
  assert.equal(byId('bfs').count, MAX_STATIONS_PER_NETWORK);
  assert.equal(byId('bfs').truncated, true);
  assert.equal(byId('canada').count, 2000);
  assert.equal(byId('canada').truncated, undefined);
  assert.equal(
    byId('safecast').count,
    1000,
    'the shared budget ran out inside Safecast',
  );
  assert.equal(byId('safecast').truncated, true);
  assert.equal(byId('radmon').count, 0);
  assert.equal(byId('radmon').truncated, true);
  assert.equal(byId('wostrahlung').truncated, true);
});

test('a station republished by Wostrahlung is not counted twice', async () => {
  const relayed = {
    unit: 'µSv/h',
    stations: [
      // BfS already reported this site at 10.00, 50.
      {
        id: 'WO-BFS',
        name: 'Ebern (relay)',
        cc: 'DE',
        src: 'de',
        lat: 50.0,
        lon: 10.0,
        v: 0.9,
        ts: '2026-10-24T20:20:00Z',
      },
      {
        id: 'FI-1',
        name: 'Helsinki Töölö',
        cc: 'FI',
        src: 'fi',
        lat: 60.1721,
        lon: 24.9322,
        v: 0.108,
        ts: '2026-10-24T20:20:00Z',
      },
    ],
  };
  const { fetchImpl } = routing({ wostrahlungEu: () => json(relayed) });
  const p = plugin({
    fetchImpl,
    now: () => Date.parse('2026-10-24T21:00:00Z'),
  });
  const answer = await call(p);

  const wostrahlung = answer.body.stations.filter(
    (row) => row.network === 'wostrahlung',
  );
  assert.deepEqual(
    wostrahlung.map((row) => row.id),
    ['FI-1', 'US-AK-ANCHORAGE'],
    'the relayed BfS row is dropped',
  );
  assert.equal(
    answer.body.stations.filter((row) => row.network === 'bfs').length,
    2,
    'the primary reading stays',
  );
  assert.equal(
    answer.body.sources.find((entry) => entry.id === 'wostrahlung').count,
    2,
    '1 EU + 1 US',
  );
});

test('the route answers GET at its own path only', async () => {
  const { fetchImpl } = routing();
  const p = plugin({ fetchImpl });
  assert.equal((await call(p, { method: 'POST' })).status, 405);
  assert.equal((await call(p, { url: '/other' })).status, 404);
});
