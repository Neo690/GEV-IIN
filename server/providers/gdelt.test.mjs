import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import {
  GDELT_ROUTE,
  createGdeltHandler,
  extractSingleZipText,
  isGdeltRoute,
  wantsFreshGdeltRead,
} from './gdelt.js';
import {
  parseGdeltLastUpdate,
  shiftGdeltTimestamp,
} from '../../src/layers/gdelt/feed.js';

const NOW = Date.UTC(2026, 11, 8, 13, 31, 0);
const STAMP = '20261208133000';

const BASE = {
  0: '1234567890',
  1: '20261208',
  5: 'USA',
  6: 'United States',
  7: 'US',
  15: 'RUS',
  16: 'Russia',
  17: 'RS',
  26: '190',
  28: '19',
  29: '4',
  31: '12',
  32: '3',
  33: '4',
  34: '-2.5',
  51: '4',
  52: 'Austin, Texas, United States',
  53: 'US',
  56: '30.2672',
  57: '-97.7431',
  59: STAMP,
  60: 'https://example.test/story',
};

function row(overrides = {}) {
  const fields = Array.from({ length: 61 }, () => '');
  for (const [index, value] of Object.entries(BASE))
    fields[Number(index)] = String(value);
  for (const [index, value] of Object.entries(overrides))
    fields[Number(index)] = value == null ? '' : String(value);
  return fields;
}

function makeZip(text, { uncompressedSize = Buffer.byteLength(text) } = {}) {
  const name = Buffer.from('gdelt.export.CSV');
  const data = Buffer.from(text);
  const compressed = deflateRawSync(data);
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0, 6);
  header.writeUInt16LE(8, 8);
  header.writeUInt32LE(compressed.length, 18);
  header.writeUInt32LE(uncompressedSize, 22);
  header.writeUInt16LE(name.length, 26);
  header.writeUInt16LE(0, 28);
  return Buffer.concat([header, name, compressed]);
}

function lastUpdateText(timestamp = STAMP) {
  return [
    `123 hash http://data.gdeltproject.org/gdeltv2/${timestamp}.export.CSV.zip`,
    `124 hash http://data.gdeltproject.org/gdeltv2/${timestamp}.mentions.CSV.zip`,
    `125 hash http://data.gdeltproject.org/gdeltv2/${timestamp}.gkg.csv.zip`,
  ].join('\n');
}

function makeResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: null,
    setHeader(key, value) {
      this.headers[key] = value;
    },
    end(body = '') {
      this.body = body;
    },
  };
}

function fakeFetch({ fail = false, timestamp = STAMP } = {}) {
  const calls = [];
  const zip = makeZip(row().join('\t'));
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (fail)
      return new Response('unavailable', {
        status: 503,
        headers: { 'content-type': 'text/plain' },
      });
    if (String(url).endsWith('lastupdate.txt'))
      return new Response(lastUpdateText(timestamp), {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      });
    return new Response(zip, {
      status: 200,
      headers: { 'content-type': 'application/zip' },
    });
  };
  return { fetchImpl, calls };
}

test('GDELT ZIP extraction reads the deflated CSV', () => {
  const text = row().join('\t');
  assert.equal(extractSingleZipText(makeZip(text)), text);
});

test('an oversized ZIP entry is refused before inflation', () => {
  const zip = makeZip('small', { uncompressedSize: 64 * 1024 * 1024 });
  assert.throws(() => extractSingleZipText(zip), /too large/);
});

test('lastupdate parsing names the export archive and previous stamps are exact', () => {
  const latest = parseGdeltLastUpdate(lastUpdateText());
  assert.equal(latest.timestamp, STAMP);
  assert.match(latest.url, /^https:\/\/data\.gdeltproject\.org\/gdeltv2\//);
  assert.equal(shiftGdeltTimestamp(STAMP, -15 * 60_000), '20261208131500');
  assert.equal(parseGdeltLastUpdate('nothing here'), null);
});

test('route helpers accept the mounted and stripped forms', () => {
  assert.equal(GDELT_ROUTE, '/api/gdelt');
  assert.equal(isGdeltRoute(''), true);
  assert.equal(isGdeltRoute('/'), true);
  assert.equal(isGdeltRoute('/api/gdelt?refresh=1'), true);
  assert.equal(isGdeltRoute('/api/other'), false);
  assert.equal(wantsFreshGdeltRead('/api/gdelt?refresh=1'), true);
  assert.equal(wantsFreshGdeltRead('/api/gdelt'), false);
});

test('the handler serves a deduplicated snapshot and caches it', async () => {
  const { fetchImpl, calls } = fakeFetch();
  const { handle } = createGdeltHandler({
    fetchImpl,
    now: () => NOW,
    windowFiles: 2,
  });
  const response = makeResponse();
  await handle({ method: 'GET', url: '/api/gdelt' }, response);
  assert.equal(response.statusCode, 200);
  const payload = JSON.parse(response.body);
  assert.equal(payload.provider, 'gdelt');
  assert.equal(payload.ok, true);
  assert.equal(payload.rows.length, 1);
  assert.equal(payload.rows[0].stableId, 'gdelt:1234567890');
  const afterFirst = calls.length;

  const cached = makeResponse();
  await handle({ method: 'GET', url: '/api/gdelt' }, cached);
  assert.equal(cached.statusCode, 200);
  assert.equal(
    calls.length,
    afterFirst,
    'a fresh cache makes no upstream read',
  );

  const forced = makeResponse();
  await handle({ method: 'GET', url: '/api/gdelt?refresh=1' }, forced);
  assert.equal(forced.statusCode, 200);
  assert.ok(calls.length > afterFirst, 'a forced read reaches upstream');
});

test('a failed refresh keeps the cached snapshot marked stale', async () => {
  const good = fakeFetch();
  let fail = false;
  const fetchImpl = async (url) => {
    if (fail)
      return new Response('unavailable', {
        status: 503,
        headers: { 'content-type': 'text/plain' },
      });
    return good.fetchImpl(url);
  };
  const { handle } = createGdeltHandler({
    fetchImpl,
    now: () => NOW,
    windowFiles: 2,
    logger: { warn() {} },
  });
  const first = makeResponse();
  await handle({ method: 'GET', url: '/api/gdelt' }, first);
  assert.equal(JSON.parse(first.body).rows.length, 1);

  fail = true;
  const stale = makeResponse();
  await handle({ method: 'GET', url: '/api/gdelt?refresh=1' }, stale);
  assert.equal(stale.statusCode, 200);
  const payload = JSON.parse(stale.body);
  assert.equal(payload.stale, true);
  assert.equal(payload.error, 'upstream');
  assert.equal(payload.rows.length, 1);
});

test('a stale snapshot keeps the generatedAt of the rows it serves', async () => {
  const { fetchImpl } = fakeFetch();
  let fail = false;
  let clock = NOW;
  const { handle } = createGdeltHandler({
    fetchImpl: async (url) => {
      if (fail) return new Response('down', { status: 503 });
      return fetchImpl(url);
    },
    now: () => clock,
    windowFiles: 2,
    logger: { warn() {} },
  });
  const first = makeResponse();
  await handle({ method: 'GET', url: '/api/gdelt' }, first);
  const original = JSON.parse(first.body).generatedAt;
  assert.equal(original, NOW);

  fail = true;
  clock = NOW + 60_000;
  const stale = makeResponse();
  await handle({ method: 'GET', url: '/api/gdelt?refresh=1' }, stale);
  const payload = JSON.parse(stale.body);
  assert.equal(payload.stale, true);
  assert.equal(payload.generatedAt, original);
});

test('an empty newest export is a failure and keeps the cached rows stale', async () => {
  const good = fakeFetch();
  const emptyZip = makeZip('');
  let empty = false;
  const { handle } = createGdeltHandler({
    fetchImpl: async (url) => {
      if (String(url).endsWith('lastupdate.txt')) return good.fetchImpl(url);
      return new Response(empty ? emptyZip : makeZip(row().join('\t')), {
        status: 200,
        headers: { 'content-type': 'application/zip' },
      });
    },
    now: () => NOW,
    windowFiles: 2,
    logger: { warn() {} },
  });
  const first = makeResponse();
  await handle({ method: 'GET', url: '/api/gdelt' }, first);
  assert.equal(JSON.parse(first.body).rows.length, 1);

  empty = true;
  const stale = makeResponse();
  await handle({ method: 'GET', url: '/api/gdelt?refresh=1' }, stale);
  assert.equal(stale.statusCode, 200);
  const payload = JSON.parse(stale.body);
  assert.equal(payload.stale, true);
  assert.equal(payload.rows.length, 1);
  assert.equal(payload.error, 'upstream');
});

test('without a cached snapshot an upstream failure answers 503', async () => {
  const { fetchImpl } = fakeFetch({ fail: true });
  const { handle } = createGdeltHandler({
    fetchImpl,
    now: () => NOW,
    windowFiles: 2,
    logger: { warn() {} },
  });
  const response = makeResponse();
  await handle({ method: 'GET', url: '/api/gdelt' }, response);
  assert.equal(response.statusCode, 503);
  const payload = JSON.parse(response.body);
  assert.equal(payload.ok, false);
  assert.equal(payload.error, 'upstream');
});

test('HEAD and non-GET methods follow the proxy contract', async () => {
  const { fetchImpl } = fakeFetch();
  const { handle } = createGdeltHandler({
    fetchImpl,
    now: () => NOW,
    windowFiles: 2,
  });
  const head = makeResponse();
  await handle({ method: 'HEAD', url: '/api/gdelt' }, head);
  assert.equal(head.statusCode, 200);
  assert.equal(head.body, '');

  const post = makeResponse();
  await handle({ method: 'POST', url: '/api/gdelt' }, post);
  assert.equal(post.statusCode, 405);
  assert.equal(post.headers.Allow, 'GET, HEAD');
});
