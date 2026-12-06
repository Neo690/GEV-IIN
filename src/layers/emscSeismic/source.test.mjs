import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildEmscQueryUrl,
  buildUpstreamUrl,
  createEmscEarthquakeSource,
  fdsnFormatInstant,
} from './source.js';

const NOW = new Date(Date.parse('2026-11-03T08:00:00.000Z'));
const FEATURE = {
  id: 'u1',
  geometry: { type: 'Point', coordinates: [5, 5, -3] },
  properties: {
    mag: 4,
    unid: 'u1',
    time: '2026-11-03T05:40:17Z',
    lat: 5,
    lon: 5,
    depth: 3,
  },
};
const ROW = {
  stableId: 'u1',
  emscId: 'u1',
  lon: 5,
  lat: 5,
  depthKm: 3,
  mag: 4,
  place: null,
  time: Date.parse('2026-11-03T05:40:17Z'),
  magtype: null,
};
const feed = (...features) => ({ type: 'FeatureCollection', features });

function response(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function sourceWith(fetchImpl) {
  return createEmscEarthquakeSource({
    now: () => NOW,
    fetchImpl,
  });
}

function relayedTarget(url) {
  const relay = new URL(url, 'http://app.test');
  assert.equal(relay.pathname, '/api/upstream', url);
  return relay.searchParams.get('url');
}

test('fdsnFormatInstant strips milliseconds and offsets', () => {
  assert.equal(
    fdsnFormatInstant(new Date('2026-11-03T05:40:17.688Z')),
    '2026-11-03T05:40:17',
  );
  assert.equal(fdsnFormatInstant(new Date(0)), '1970-01-01T00:00:00');
});

test('buildEmscQueryUrl targets the 24h M2.5+ json window for the requested moment', () => {
  const now = Date.parse('2026-11-03T08:00:00.000Z');
  const url = buildEmscQueryUrl({ now: new Date(now) });
  const parsed = new URL(url);
  assert.equal(
    `${parsed.protocol}//${parsed.host}${parsed.pathname}`,
    'https://www.seismicportal.eu/fdsnws/event/1/query',
  );
  assert.equal(parsed.searchParams.get('format'), 'json');
  assert.equal(parsed.searchParams.get('minmagnitude'), '2.5');
  assert.equal(parsed.searchParams.get('limit'), '1500');
  assert.equal(parsed.searchParams.get('starttime'), '2026-11-02T08:00:00');
  assert.equal(parsed.searchParams.get('endtime'), '2026-11-03T08:00:00');
});

test('buildUpstreamUrl encodes the whole FDSN query as the relay target', () => {
  const direct = buildEmscQueryUrl({ now: NOW });
  const relay = buildUpstreamUrl(direct);
  assert.ok(relay.startsWith('/api/upstream?url='));
  assert.equal(relayedTarget(relay), direct);
});

test('a direct feed is validated whole, and a direct 204 is an empty snapshot', async () => {
  let calls = 0;
  const rows = await sourceWith(async () => {
    calls += 1;
    return response(200, feed(FEATURE));
  }).getSnapshot();
  assert.deepEqual(rows, [ROW]);
  assert.equal(calls, 1);

  calls = 0;
  const empty = await sourceWith(async () => {
    calls += 1;
    return response(204);
  }).getSnapshot();
  assert.deepEqual(empty, []);
  assert.equal(calls, 1);
});

test('a browser-refused direct read retries the same FDSN query through /api/upstream', async () => {
  const calls = [];
  const source = sourceWith(async (url) => {
    calls.push(url);
    if (calls.length === 1) throw new TypeError('Failed to fetch');
    return response(200, feed(FEATURE));
  });

  assert.deepEqual(await source.getSnapshot(), [ROW]);
  assert.equal(calls.length, 2);
  assert.equal(relayedTarget(calls[1]), calls[0]);
});

test('a transient direct answer also retries through the relay', async () => {
  const calls = [];
  const source = sourceWith(async (url) => {
    calls.push(url);
    return calls.length === 1 ? response(502) : response(200, feed(FEATURE));
  });

  assert.deepEqual(await source.getSnapshot(), [ROW]);
  assert.equal(calls.length, 2);
  assert.equal(relayedTarget(calls[1]), calls[0]);
});

test('a relay 204 remains an empty snapshot rather than an empty JSON body', async () => {
  const calls = [];
  const source = sourceWith(async (url) => {
    calls.push(url);
    if (calls.length === 1) throw new TypeError('Failed to fetch');
    return response(204);
  });

  assert.deepEqual(await source.getSnapshot(), []);
  assert.equal(calls.length, 2);
});

test('a relay failure fails the snapshot, and a failed response is not parsed', async () => {
  const calls = [];
  const source = sourceWith(async (url) => {
    calls.push(url);
    return response(calls.length === 1 ? 502 : 503);
  });

  await assert.rejects(source.getSnapshot(), /EMSC HTTP 503/);
  assert.equal(calls.length, 2);
  assert.equal(relayedTarget(calls[1]), calls[0]);
});

test('a malformed direct or relayed payload is rejected after validation', async () => {
  let calls = 0;
  const direct = sourceWith(async () => {
    calls += 1;
    return response(200, { features: null });
  });
  await assert.rejects(direct.getSnapshot(), /Malformed EMSC response/);
  assert.equal(calls, 1, 'a malformed body is not a connection failure');

  calls = 0;
  const relayed = sourceWith(async () => {
    calls += 1;
    if (calls === 1) throw new TypeError('Failed to fetch');
    return response(200, { features: null });
  });
  await assert.rejects(relayed.getSnapshot(), /Malformed EMSC response/);
  assert.equal(calls, 2);
});

test('an aborted direct read does not start the relay fallback', async () => {
  const controller = new AbortController();
  const calls = [];
  const source = sourceWith(async () => {
    calls.push('fetch');
    controller.abort();
    throw Object.assign(new Error('aborted'), { name: 'AbortError' });
  });

  await assert.rejects(source.getSnapshot({ signal: controller.signal }), {
    name: 'AbortError',
  });
  assert.equal(calls.length, 1);
});
