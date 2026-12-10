// src/layers/insider/records.test.mjs
// Pure validation and mapping — no viewer, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_INSIDER_FILINGS, normalizeInsiderPayload } from './records.js';
import { filingLabel, isAmendment, mapAnalystRecord } from './model.js';
import { createInsiderLayer } from './index.js';

test('proxy payload: validates rows and rejects a non-list', () => {
  const validated = normalizeInsiderPayload({
    rows: [
      {
        id: 'A-1',
        formType: '4',
        company: 'ACME',
        insider: 'J DOE',
        issuerCik: '1',
        insiderCik: '2',
        filedAt: 5,
        filedDay: '2026-12-09',
        filingUrl: 'https://www.sec.gov/example',
      },
    ],
  });
  assert.equal(validated.length, 1);
  assert.equal(validated[0].company, 'ACME');
  assert.equal(validated[0].filedDay, '2026-12-09');
  assert.equal(normalizeInsiderPayload({ rows: 'nope' }), null);
  assert.equal(normalizeInsiderPayload(null), null);
  assert.deepEqual(normalizeInsiderPayload({ rows: [] }), []);
});

test('proxy payload: rows without an id are dropped, not fatal', () => {
  const validated = normalizeInsiderPayload({
    rows: [{ id: '  ' }, { id: 'A-1', company: 'X' }],
  });
  assert.equal(validated.length, 1);
  assert.equal(validated[0].id, 'A-1');
});

test('proxy payload: the row count is capped', () => {
  const rows = Array.from({ length: MAX_INSIDER_FILINGS + 10 }, (_, i) => ({
    id: `A-${i}`,
  }));
  assert.equal(normalizeInsiderPayload({ rows }).length, MAX_INSIDER_FILINGS);
});

test('analyst record: fields map, missing becomes null, id falls back', () => {
  const record = mapAnalystRecord(
    { id: 'A-1', formType: '4', company: 'X', insider: 'Y', filedAt: 5 },
    2,
  );
  assert.equal(record.id, 'A-1');
  assert.equal(record.company, 'X');
  assert.equal(record.filedAt, 5);
  assert.equal(record.filedDay, null);
  assert.equal(record.amendment, false);
  const fallback = mapAnalystRecord({}, 2);
  assert.equal(fallback.id, 'INSIDER-0002');
  for (const value of Object.values(fallback)) {
    assert.notEqual(value, undefined);
  }
});

test('label: missing sides stay readable', () => {
  assert.equal(
    filingLabel({ company: 'ACME', insider: 'J DOE' }),
    'ACME — J DOE',
  );
  assert.equal(filingLabel({}), 'Unknown issuer — Unknown reporting owner');
});

test('amendment flag follows the form type', () => {
  assert.equal(isAmendment('4/A'), true);
  assert.equal(isAmendment('4'), false);
});

test('layer stats carry the newest filing time for the live canary', async () => {
  const layer = createInsiderLayer({
    source: {
      getSnapshot: async () => [
        {
          id: 'B',
          company: 'BETA',
          insider: 'K ROE',
          filedAt: 1_000,
          filedDay: '2026-12-09',
        },
        {
          id: 'A',
          company: 'ACME',
          insider: 'J DOE',
          filedAt: 2_000,
          filedDay: '2026-12-10',
        },
      ],
    },
  });
  layer.init();
  layer.enable();
  await layer.update();
  const stats = layer.getStats();
  assert.equal(stats.count, 2);
  assert.equal(stats.latestFiledAt, 2_000);
  assert.equal(stats.lastError, null);
  layer.destroy();
});

test('layer stats have no filing time when no row carries one', async () => {
  const layer = createInsiderLayer({
    source: { getSnapshot: async () => [{ id: 'A', filedAt: null }] },
  });
  layer.init();
  layer.enable();
  await layer.update();
  assert.equal(layer.getStats().latestFiledAt, null);
  layer.destroy();
});
