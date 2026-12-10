// server/providers/insider.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  INSIDER_COUNT,
  INSIDER_ROUTE,
  buildInsiderUrl,
  createInsiderHandler,
  insiderFailure,
  mapTracefourRow,
  parseTracefourPayload,
} from './insider.js';

test('insider url reads Tracefour open-market filings', () => {
  const url = new URL(buildInsiderUrl());
  assert.equal(
    url.origin + url.pathname,
    'https://tracefour.com/v1/filings',
  );
  assert.equal(url.searchParams.get('direction'), 'all');
  assert.equal(url.searchParams.get('limit'), String(INSIDER_COUNT));
});

test('insider url clamps the count Tracefour accepts', () => {
  assert.equal(
    new URL(buildInsiderUrl({ count: 0 })).searchParams.get('limit'),
    '1',
  );
  assert.equal(
    new URL(buildInsiderUrl({ count: 10_000 })).searchParams.get('limit'),
    '500',
  );
});

test('a Tracefour row maps to the layer row shape', () => {
  const row = mapTracefourRow({
    cik: '1121788',
    filedAt: '2026-12-10T02:55:04.000Z',
    filingId: '0001193125-26-492433-0',
    formType: '4',
    issuerName: 'GARMIN LTD',
    issuerTicker: 'GRMN',
    ownerName: 'MINARD LAURIE A',
    ownerTitle: 'VP, Human Resources',
    rawFilingUrl:
      'https://www.sec.gov/Archives/edgar/data/2011960/000119312526492433/0001193125-26-492433-index.htm',
    transactionDate: '2026-12-08',
  });
  assert.deepEqual(row, {
    id: '0001193125-26-492433-0',
    formType: '4',
    company: 'GARMIN LTD',
    insider: 'MINARD LAURIE A',
    issuerCik: '2011960',
    insiderCik: '1121788',
    filedAt: Date.parse('2026-12-10T02:55:04.000Z'),
    filedDay: '2026-12-09',
    filingUrl:
      'https://www.sec.gov/Archives/edgar/data/2011960/000119312526492433/0001193125-26-492433-index.htm',
  });
});

test('Tracefour payload sorts newest first and rejects unusable rows', () => {
  const older = {
    filingId: 'a',
    issuerName: 'OLD CO',
    ownerName: 'DOE JANE',
    filedAt: '2026-12-08T12:00:00.000Z',
  };
  const newer = {
    filingId: 'b',
    issuerName: 'NEW CO',
    ownerName: 'ROE RICHARD',
    filedAt: '2026-12-09T12:00:00.000Z',
  };
  const parsed = parseTracefourPayload({ data: [older, newer] });
  assert.deepEqual(
    parsed.rows.map((row) => row.id),
    ['b', 'a'],
  );
  assert.equal(parsed.rows[0].filedDay, '2026-12-09');
  assert.equal(parseTracefourPayload({ data: [{}] }), null);
  assert.equal(parseTracefourPayload({ rows: [] }), null);
});

function fakeResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) {
      this.headers[name] = value;
    },
    end(body) {
      this.body = body ?? '';
    },
  };
}

async function call(handler) {
  const response = fakeResponse();
  await handler.handle({ method: 'GET' }, response);
  return response;
}

const LIVE_ROW = {
  cik: '1121788',
  filedAt: '2026-12-10T02:55:04.000Z',
  filingId: '0001193125-26-492433-0',
  formType: '4',
  issuerName: 'GARMIN LTD',
  ownerName: 'MINARD LAURIE A',
  rawFilingUrl:
    'https://www.sec.gov/Archives/edgar/data/2011960/000119312526492433/0001193125-26-492433-index.htm',
};

test('handler answers mapped rows and caches the result', async () => {
  let calls = 0;
  const handler = createInsiderHandler({
    fetchImpl: async () => {
      calls += 1;
      return new Response(JSON.stringify({ data: [LIVE_ROW] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
    now: () => 1_000,
    cacheMs: 60_000,
  });
  const first = await call(handler);
  assert.equal(first.statusCode, 200);
  const payload = JSON.parse(first.body);
  assert.equal(payload.ok, true);
  assert.equal(payload.rows.length, 1);
  assert.equal(payload.rows[0].company, 'GARMIN LTD');
  const second = await call(handler);
  assert.equal(second.statusCode, 200);
  assert.equal(calls, 1);
});

test('an upstream 429 becomes a 503 without a payload', async () => {
  const handler = createInsiderHandler({
    fetchImpl: async () => new Response('', { status: 429 }),
    now: () => 1_000,
  });
  const response = await call(handler);
  assert.equal(response.statusCode, 503);
  assert.equal(JSON.parse(response.body).error, 'upstream 429');
});

test('route and failure defaults stay stable', () => {
  assert.equal(INSIDER_ROUTE, '/api/insider');
  assert.deepEqual(insiderFailure('upstream', { generatedAt: 1 }), {
    ok: false,
    rows: [],
    error: 'upstream',
    generatedAt: 1,
  });
});
