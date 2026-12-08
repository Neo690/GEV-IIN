import test from 'node:test';
import assert from 'node:assert/strict';
import { collectGdeltSnapshot } from './feed.js';

const NOW = Date.UTC(2026, 11, 8, 13, 31, 0);
const STAMP = '20261208133000';

const BASE = {
  0: '1234567890',
  1: '20261208',
  26: '190',
  28: '19',
  29: '4',
  31: '7',
  51: '4',
  52: 'Austin, Texas, United States',
  53: 'US',
  56: '30.2672',
  57: '-97.7431',
  59: STAMP,
  60: 'https://example.test/story',
};

function row() {
  const fields = Array.from({ length: 61 }, () => '');
  for (const [index, value] of Object.entries(BASE))
    fields[Number(index)] = String(value);
  return fields;
}

function lastUpdateText() {
  return `123 hash http://data.gdeltproject.org/gdeltv2/${STAMP}.export.CSV.zip`;
}

function response(body, status = 200) {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/plain' },
  });
}

/**
 * Answer the newest archive with a marker the unzip stub turns into CSV, and
 * the older archive with `older` so each test can choose how it degrades.
 */
function fixtureFetch(older) {
  return async (url) => {
    if (String(url).endsWith('lastupdate.txt'))
      return response(lastUpdateText());
    if (String(url).includes(STAMP)) return response('NEWEST');
    return older;
  };
}

function unzipNewest(bytes) {
  return new TextDecoder().decode(bytes) === 'NEWEST'
    ? row().join('\t')
    : 'not an export row';
}

test('a missing older archive is counted while the newest rows still load', async () => {
  const snapshot = await collectGdeltSnapshot({
    fetchImpl: fixtureFetch(response('missing', 404)),
    unzip: unzipNewest,
    now: () => NOW,
    windowFiles: 2,
  });
  assert.equal(snapshot.rows.length, 1);
  assert.equal(snapshot.rows[0].stableId, 'gdelt:1234567890');
  assert.equal(snapshot.missingFiles, 1);
  assert.equal(snapshot.totalRows, 1);
  assert.equal(snapshot.dropped, 0);
});

test('an unreadable older export is counted without failing the snapshot', async () => {
  const snapshot = await collectGdeltSnapshot({
    fetchImpl: fixtureFetch(response('BROKEN')),
    unzip: unzipNewest,
    now: () => NOW,
    windowFiles: 2,
  });
  assert.equal(snapshot.rows.length, 1);
  assert.equal(snapshot.missingFiles, 1);
  assert.equal(snapshot.rows[0].provider, 'gdelt');
  assert.equal(snapshot.rows[0].geoPrecision, 'action');
});
