import test from 'node:test';
import assert from 'node:assert/strict';
import {
  QUAD_CLASS_LEGEND,
  normalizeGdeltExportRows,
  normalizeGdeltSnapshot,
  parseGdeltDay,
  parseGdeltExportCsv,
  parseGdeltTimestamp,
} from './records.js';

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
  30: '-10',
  31: '12',
  32: '3',
  33: '4',
  34: '-2.5',
  35: '4',
  36: 'Washington, United States',
  40: '38.9',
  41: '-77.0',
  43: '4',
  44: 'Moscow, Russia',
  48: '55.75',
  49: '37.6',
  51: '4',
  52: 'Kyiv, Ukraine',
  53: 'UP',
  56: '50.45',
  57: '30.52',
  59: '20261208133000',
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

function csv(rows) {
  return rows.map((fields) => fields.join('\t')).join('\n');
}

test('the fixed-width export parses and a short line invalidates the document', () => {
  const text = csv([row(), row({ 0: '1234567891' })]);
  const parsed = parseGdeltExportCsv(`${text}\n`);
  assert.equal(parsed?.length, 2);
  assert.equal(parsed[0].length, 61);
  assert.equal(parseGdeltExportCsv(csv([row().slice(0, 60)])), null);
  assert.equal(parseGdeltExportCsv(''), null);
  assert.equal(parseGdeltExportCsv('\n\n'), null);
  assert.equal(parseGdeltExportCsv(null), null);
});

test('compact GDELT timestamps are parsed as UTC and reject rollovers', () => {
  assert.equal(
    parseGdeltTimestamp('20261208133000'),
    Date.UTC(2026, 11, 8, 13, 30, 0),
  );
  assert.equal(parseGdeltTimestamp('20261308133000'), null);
  assert.equal(parseGdeltTimestamp('20260230133000'), null);
  assert.equal(parseGdeltTimestamp('not-a-date'), null);
  assert.equal(parseGdeltDay('20261208'), Date.UTC(2026, 11, 8));
  assert.equal(parseGdeltDay('2026128'), null);
});

test('the action location is preferred, then actor 1, then actor 2', () => {
  const action = normalizeGdeltExportRows([row()]);
  assert.equal(action.rows[0].geoPrecision, 'action');
  assert.equal(action.rows[0].geoName, 'Kyiv, Ukraine');
  assert.equal(action.rows[0].lat, 50.45);
  assert.equal(action.rows[0].lon, 30.52);

  const actor1 = normalizeGdeltExportRows([row({ 51: '0', 56: '', 57: '' })]);
  assert.equal(actor1.rows[0].geoPrecision, 'actor1');
  assert.equal(actor1.rows[0].geoName, 'Washington, United States');
  assert.equal(actor1.rows[0].lat, 38.9);

  const actor2 = normalizeGdeltExportRows([
    row({ 51: '0', 56: '', 57: '', 35: '0', 40: '', 41: '' }),
  ]);
  assert.equal(actor2.rows[0].geoPrecision, 'actor2');
  assert.equal(actor2.rows[0].geoName, 'Moscow, Russia');
  assert.equal(actor2.rows[0].lat, 55.75);
});

test('a row without any GDELT geography is dropped, never placed at 0,0', () => {
  const result = normalizeGdeltExportRows([
    row({
      35: '0',
      40: '',
      41: '',
      43: '0',
      48: '',
      49: '',
      51: '0',
      56: '',
      57: '',
    }),
  ]);
  assert.equal(result.rows.length, 0);
  assert.equal(result.dropped, 1);
});

test('Null Island is not accepted as a location', () => {
  const result = normalizeGdeltExportRows([
    row({
      35: '0',
      40: '',
      41: '',
      43: '0',
      48: '',
      49: '',
      51: '4',
      56: '0',
      57: '0',
    }),
  ]);
  assert.equal(result.rows.length, 0);
  assert.equal(result.dropped, 1);
  assert.equal(
    normalizeGdeltSnapshot([
      { stableId: 'gdelt:null', lat: 0, lon: 0, timeMs: 1 },
    ]),
    null,
  );
});

test('duplicate GlobalEventIDs collapse to the observation with most mentions', () => {
  const result = normalizeGdeltExportRows([
    row({ 31: '2' }),
    row({ 31: '9' }),
    row({ 0: '1234567891', 31: '4' }),
  ]);
  assert.equal(result.rows.length, 2);
  assert.equal(result.uniqueRows, 2);
  assert.equal(
    result.rows.find((entry) => entry.stableId === 'gdelt:1234567890').mentions,
    9,
  );
});

test('a missing GlobalEventID gets a composite identity that still deduplicates', () => {
  const result = normalizeGdeltExportRows([
    row({ 0: '' }),
    row({ 0: '' }),
    row({ 0: '', 26: '191' }),
  ]);
  assert.equal(result.rows.length, 2);
  assert.ok(
    result.rows.every((entry) => entry.stableId.startsWith('gdelt:composite:')),
  );
});

test('the publication window filters old and future rows', () => {
  const start = Date.UTC(2026, 11, 8, 12, 30);
  const end = Date.UTC(2026, 11, 8, 13, 45);
  assert.equal(
    normalizeGdeltExportRows([row()], {
      windowStartMs: start,
      windowEndMs: end,
    }).rows.length,
    1,
  );
  assert.equal(
    normalizeGdeltExportRows([row()], {
      windowStartMs: Date.UTC(2026, 11, 8, 14, 0),
    }).rows.length,
    0,
  );
  assert.equal(
    normalizeGdeltExportRows([row()], {
      windowEndMs: Date.UTC(2026, 11, 8, 13, 0),
    }).rows.length,
    0,
  );
});

test('the row cap keeps the most-mentioned events and reports truncation', () => {
  const result = normalizeGdeltExportRows(
    [
      row({ 0: 'a', 31: '1' }),
      row({ 0: 'b', 31: '30' }),
      row({ 0: 'c', 31: '10' }),
    ],
    { maxEvents: 2 },
  );
  assert.equal(result.rows.length, 2);
  assert.equal(result.uniqueRows, 3);
  assert.equal(result.truncated, true);
  assert.equal(result.rows[0].stableId, 'gdelt:b');
});

test('the proxy snapshot validator deduplicates and rejects unusable payloads', () => {
  const valid = {
    stableId: 'gdelt:1',
    lat: 10,
    lon: 20,
    timeMs: 1000,
    quadClass: 3,
    mentions: 5,
    type: 'Threaten',
  };
  const normalized = normalizeGdeltSnapshot({
    rows: [
      valid,
      { ...valid, mentions: 9 },
      { ...valid, stableId: '2', lat: 999 },
    ],
  });
  assert.equal(normalized.rows.length, 1);
  assert.equal(normalized.rows[0].mentions, 9);
  assert.equal(normalized.rows[0].provider, 'gdelt');
  assert.equal(normalized.dropped, 1);

  assert.equal(normalizeGdeltSnapshot({ rows: 'nope' }), null);
  assert.equal(
    normalizeGdeltSnapshot({ rows: [{ ...valid, lat: 999 }] }),
    null,
  );
  assert.equal(normalizeGdeltSnapshot({ rows: [] }), null);
});

test('the quad-class legend covers every CAMEO class', () => {
  assert.deepEqual(QUAD_CLASS_LEGEND, [4, 3, 2, 1]);
});
