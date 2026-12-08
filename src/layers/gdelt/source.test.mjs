import test from 'node:test';
import assert from 'node:assert/strict';
import { createGdeltSource } from './source.js';

const row = {
  stableId: 'gdelt:1',
  provider: 'gdelt',
  lat: 10,
  lon: 20,
  timeMs: 1000,
  mentions: 4,
  quadClass: 4,
  type: 'Fight',
};

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

const payload = {
  ok: true,
  provider: 'gdelt',
  error: null,
  generatedAt: 1234,
  windowStart: 100,
  windowEnd: 200,
  truncated: false,
  missingFiles: 0,
  totalRows: 1,
  dropped: 0,
  uniqueRows: 1,
  rows: [row],
};

test('the source accepts a GDELT payload and carries its provenance', async () => {
  const source = createGdeltSource({
    fetchImpl: async () => response(payload),
  });
  const snapshot = await source.getSnapshot();
  assert.equal(snapshot.rows.length, 1);
  assert.equal(snapshot.rows[0].stableId, 'gdelt:1');
  assert.equal(snapshot.generatedAt, 1234);
  assert.equal(snapshot.windowStart, 100);
  assert.equal(snapshot.missingFiles, 0);
  assert.equal(snapshot.totalRows, 1);
  assert.equal(snapshot.dropped, 0);
  assert.equal(snapshot.stale, false);
});

test('a manual read asks the proxy to bypass its cache', async () => {
  let seen = null;
  const source = createGdeltSource({
    fetchImpl: async (url) => {
      seen = url;
      return response(payload);
    },
  });
  await source.getSnapshot({ force: true });
  assert.match(seen, /\/api\/gdelt\?refresh=1$/);
});

test('the source refuses a payload from another provider', async () => {
  const source = createGdeltSource({
    fetchImpl: async () => response({ ...payload, provider: 'acled' }),
  });
  await assert.rejects(
    source.getSnapshot(),
    (error) => error.code === 'unparseable',
  );
});

test('the source refuses an empty snapshot instead of clearing the layer', async () => {
  const source = createGdeltSource({
    fetchImpl: async () => response({ ...payload, rows: [] }),
  });
  await assert.rejects(
    source.getSnapshot(),
    (error) => error.code === 'unparseable',
  );
});

test('the source keeps the proxy error code on a failed read', async () => {
  const source = createGdeltSource({
    fetchImpl: async () => response({ error: 'upstream' }, 503),
  });
  await assert.rejects(
    source.getSnapshot(),
    (error) => error.code === 'upstream',
  );
});

test('a stale snapshot with rows still hydrates the layer and names its error', async () => {
  const source = createGdeltSource({
    fetchImpl: async () =>
      response({ ...payload, stale: true, error: 'upstream' }),
  });
  const snapshot = await source.getSnapshot();
  assert.equal(snapshot.rows.length, 1);
  assert.equal(snapshot.stale, true);
  assert.equal(snapshot.error, 'upstream');
});
