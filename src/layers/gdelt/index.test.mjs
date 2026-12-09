import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { getCatalog, setLocale } from '../../i18n/index.js';
import { CAMEO_ROOT_LABELS } from './records.js';
import { createGdeltLayer } from './index.js';

afterEach(() => setLocale('en'));

function eventRow(id, overrides = {}) {
  return {
    stableId: id,
    provider: 'gdelt',
    lat: 30.2672,
    lon: -97.7431,
    timeMs: Date.parse('2026-12-08T13:30:00Z'),
    eventCode: '190',
    eventRootCode: '19',
    quadClass: 4,
    type: 'Fight',
    subType: '190',
    actors: 'Group A / Group B',
    country: 'US',
    geoName: 'Austin, Texas, United States',
    geoPrecision: 'action',
    mentions: 9,
    sources: 2,
    articles: 3,
    tone: -2.5,
    goldstein: -10,
    sourceUrl: 'https://example.test/story',
    ...overrides,
  };
}

function harness(rows = [eventRow('gdelt:1')], source = null) {
  const credits = new Set();
  const viewer = {
    dataSources: {
      added: [],
      removed: [],
      add(source) {
        this.added.push(source);
      },
      remove(source) {
        this.removed.push(source);
      },
    },
    creditDisplay: {
      addStaticCredit: (credit) => credits.add(credit),
      removeStaticCredit: (credit) => credits.delete(credit),
    },
    scene: { requestRender() {} },
  };
  const layer = createGdeltLayer({
    source: source ?? {
      getSnapshot: async () => ({
        rows,
        generatedAt: Date.parse('2026-12-08T13:31:00Z'),
        windowStart: Date.parse('2026-12-08T12:30:00Z'),
        windowEnd: Date.parse('2026-12-08T13:45:00Z'),
        truncated: false,
        missingFiles: 0,
        totalRows: 2,
        dropped: 0,
        stale: false,
        error: null,
      }),
    },
  });
  return { layer, viewer, credits };
}

test('the enabled layer owns its data source, credit and readout', async () => {
  const { layer, viewer, credits } = harness([
    eventRow('gdelt:1', { mentions: 9 }),
    eventRow('gdelt:2', { mentions: 3, quadClass: 1 }),
  ]);
  layer.init(viewer);
  assert.equal(await layer.update(), true);
  layer.enable();

  assert.equal(layer.getStats().count, 2);
  assert.equal(layer.getStats().missingFiles, 0);
  assert.equal(layer.getStats().dropped, 0);
  assert.deepEqual(
    viewer.dataSources.added[0].entities.values.map((entity) => entity.id),
    ['gdelt:1', 'gdelt:2'],
  );
  assert.equal(credits.size, 1);
  assert.equal(layer.getRowControls().legend.length, 4);
  assert.equal(layer.getRowControls().list.items.length, 2);
  assert.match(layer.getRowControls().list.items[0].lead, /9 mentions/);
  assert.equal(layer.getRecentEvents(1)[0].id, 'gdelt:1');
  assert.equal(layer.getAnalystRecords(10).length, 2);

  layer.disable();
  assert.equal(credits.size, 0);
  layer.destroy();
  assert.equal(viewer.dataSources.removed.length, 1);
});

test('recent events translate every CAMEO type in every catalog', async () => {
  const types = [...Object.values(CAMEO_ROOT_LABELS), 'Other event'];
  const rows = types.map((type, index) =>
    eventRow(`gdelt:${index}`, { type, mentions: 1 }),
  );
  const { layer, viewer } = harness(rows);
  layer.init(viewer);
  await layer.update();
  layer.enable();
  try {
    for (const locale of ['ar', 'es', 'fr', 'ru', 'zh-CN']) {
      setLocale(locale);
      const catalog = getCatalog(locale);
      const items = new Map(
        layer.getRecentEvents(types.length).map((item) => [item.id, item.text]),
      );
      for (const [index, type] of types.entries()) {
        const label = catalog[type];
        assert.ok(label && label !== type, `${locale}: ${type}`);
        assert.equal(items.get(`gdelt:${index}`), `${label} · US`);
      }
    }
  } finally {
    layer.destroy();
  }
});

test('the layer skips rows without a usable position', async () => {
  const { layer, viewer } = harness([
    eventRow('gdelt:1'),
    eventRow('gdelt:2', { lat: 999 }),
    eventRow('gdelt:3', { lat: 0, lon: 0 }),
  ]);
  layer.init(viewer);
  await layer.update();
  layer.enable();
  assert.equal(layer.getStats().count, 1);
  assert.equal(layer.getRecentEvents().length, 1);
  assert.equal(layer.getAnalystRecords(10).length, 1);
  assert.equal(layer.getRecentEvents()[0].id, 'gdelt:1');
});

test('a manual refresh asks the source for a fresh read', async () => {
  let force = null;
  const source = {
    getSnapshot: async (options) => {
      force = options.force;
      return { rows: [eventRow('gdelt:1')], generatedAt: Date.now() };
    },
  };
  const { layer, viewer } = harness([], source);
  layer.init(viewer);
  await layer.refresh();
  assert.equal(force, true);
});

test('an upstream error leaves the last good rows and reports the code', async () => {
  const source = {
    getSnapshot: async () => ({
      rows: [eventRow('gdelt:1')],
      generatedAt: Date.now(),
      error: 'upstream',
      stale: true,
      missingFiles: 1,
      totalRows: 3,
      dropped: 2,
    }),
  };
  const { layer, viewer } = harness([], source);
  layer.init(viewer);
  await layer.update();
  assert.equal(layer.getStats().count, 1);
  assert.equal(layer.getLastError(), 'upstream');
  assert.equal(layer.getStats().stale, true);
  assert.equal(layer.getStats().missingFiles, 1);
  assert.equal(layer.getStats().totalRows, 3);
  assert.equal(layer.getStats().dropped, 2);
  assert.match(layer.getRowControls().info, /GDELT feed unavailable/);
  assert.match(layer.getRowControls().info, /1 file missing/);
  assert.match(layer.getRowControls().info, /Cached/);
  assert.doesNotMatch(layer.getRowControls().info, /upstream/);
});

test('the row reports the top slice when the cap truncated the feed', async () => {
  const source = {
    getSnapshot: async () => ({
      rows: [eventRow('gdelt:1')],
      generatedAt: Date.now(),
      truncated: true,
      uniqueRows: 6687,
      totalRows: 6687,
      dropped: 54,
    }),
  };
  const { layer, viewer } = harness([], source);
  layer.init(viewer);
  await layer.update();
  assert.equal(layer.getStats().dropped, 54);
  assert.match(layer.getRowControls().info, /Top 1 of 6687/);
});

test('a malformed snapshot is refused without replacing the display', async () => {
  const source = {
    getSnapshot: async () => ({ rows: 'nope' }),
  };
  const { layer, viewer } = harness([], source);
  layer.init(viewer);
  assert.equal(await layer.update(), false);
  assert.equal(layer.getLastError(), 'unparseable');
});
