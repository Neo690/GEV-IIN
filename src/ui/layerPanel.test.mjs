import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('panel presentation places Transit between Street Traffic and Bike Share in Movement', () => {
  const source = readFileSync(
    new URL('./layerPanel.js', import.meta.url),
    'utf8',
  );
  const declarations = source.slice(
    source.indexOf('const PANEL_GROUPS ='),
    source.indexOf('const PANEL_POSITIONS ='),
  );
  const order = JSON.parse(
    runInNewContext(
      `const msg = (text) => text;\n${declarations}\nJSON.stringify(PANEL_ORDER)`,
    ),
  );
  assert.deepEqual(
    order.filter(({ label }) => label === 'Movement').map(({ id }) => id),
    [
      'satellites',
      'flights',
      'military',
      'local-adsb',
      'ais-live-vessels',
      'fishing-effort',
      'traffic',
      'transit',
      'bikeshare',
    ],
  );
  assert.equal(order.filter(({ id }) => id === 'transit').length, 1);
});

test('partial feed controls distinguish incomplete records from stale data and outages', async () => {
  const { LayerPanel, layerFeedState } = await import('./layerPanel.js');
  const classes = new Map();
  const attrs = new Map();
  const button = {
    classList: { toggle: (key, value) => classes.set(key, value) },
    dataset: {},
    setAttribute: (key, value) => attrs.set(key, value),
  };
  const layer = {
    id: 'ais-live-vessels',
    name: 'Live Vessels',
    source: 'AISStream',
    enabled: true,
    stats: {
      partial: true,
      stale: false,
      count: 2,
      acceptedRowCount: 2,
      rawRowCount: 3,
      lastUpdate: Date.now(),
    },
  };
  const panel = LayerPanel.prototype;
  panel._syncToggleButton(button, layer);
  assert.equal(button.textContent, 'PARTIAL');
  assert.equal(button.dataset.feedState, 'partial');
  assert.equal(classes.get('feed-partial'), true);
  assert.equal(classes.get('feed-stale'), false);
  assert.match(attrs.get('aria-label'), /PARTIAL/);
  assert.match(
    panel._buildMetaText(layer),
    /^PARTIAL · AISStream · 2 of 3 records accepted · /,
  );
  assert.match(
    panel._buildMetaText({
      ...layer,
      stats: { ...layer.stats, rawRowCount: 2 },
    }),
    /incomplete snapshot/,
  );
  assert.equal(layerFeedState({ ...layer.stats, stale: true }), 'stale');
  assert.equal(
    layerFeedState({ ...layer.stats, error: 'Connection lost' }),
    'degraded',
  );
  assert.equal(
    layerFeedState({ ...layer.stats, status: 'unavailable' }),
    'unavailable',
  );
  assert.equal(layerFeedState({ ...layer.stats, loading: true }), 'loading');
  layer.stats = { ...layer.stats, partial: false };
  panel._syncToggleButton(button, layer);
  assert.equal(button.textContent, 'ON');
  assert.equal(classes.get('feed-partial'), false);
  layer.enabled = false;
  panel._syncToggleButton(button, layer);
  assert.equal(button.textContent, 'OFF');
});

test('a row that answers an operator action becomes a polite live region', async () => {
  const { LayerPanel } = await import('./layerPanel.js');
  const { railFixture } = await import('./railTestFixture.mjs');
  const f = railFixture();
  const previousDocument = globalThis.document;
  globalThis.document = f.document;
  const layers = [
    {
      id: 'device-sweep',
      name: 'Device Sweep',
      icon: '*',
      source: 'Your own nmap scan',
      enabled: true,
      showInTogglePanel: true,
      stats: {},
    },
    {
      id: 'flights',
      name: 'Live Flights',
      icon: '*',
      source: 'ADS-B',
      enabled: true,
      showInTogglePanel: true,
      stats: {},
    },
  ];
  const panel = new LayerPanel({
    getLayers: () => layers,
    isEnabled: () => true,
    setEnabled() {},
    setLayerParams() {},
    hasRowControls: () => true,
    subscribeRowControls() {},
    getRowControls: (id) => ({
      info:
        id === 'device-sweep'
          ? 'Imported 4 devices from home-nmap.xml'
          : '12 in view · ADS-B',
      announce: id === 'device-sweep',
    }),
  });
  const infoOf = (id) =>
    f
      .find((node) => node.dataset.layerId === id)
      .querySelector('.data-toggle-controls-info');
  try {
    panel.mount(f.container);
    const sweep = infoOf('device-sweep');
    assert.equal(
      sweep.textContent,
      'Imported 4 devices from home-nmap.xml',
      'the line itself is unchanged',
    );
    assert.equal(sweep.getAttribute('role'), 'status');
    assert.equal(sweep.getAttribute('aria-live'), 'polite');
    assert.equal(sweep.getAttribute('aria-atomic'), 'true');
    // A count a provider row repaints on every refresh is not an answer to an
    // action, so it stays a plain line instead of talking over the globe.
    const flights = infoOf('flights');
    assert.equal(flights.getAttribute('role'), null);
    assert.equal(flights.getAttribute('aria-live'), null);
  } finally {
    panel.destroy();
    globalThis.document = previousDocument;
  }
});

test('readout rows contain only toggles and metadata; ordinary rows retain controls', async () => {
  const { LayerPanel } = await import('./layerPanel.js');
  const { railFixture } = await import('./railTestFixture.mjs');
  const f = railFixture();
  const previousDocument = globalThis.document;
  globalThis.document = f.document;
  const ids = [
    'wind',
    'weather-radar',
    'weather-satellite',
    'weather-lightning',
    'weather-cyclones',
    'other',
  ];
  let refresh;
  const layers = ids.map((id) => ({
    id,
    name: id,
    icon: '*',
    source: 'Source',
    enabled: true,
    showInTogglePanel: true,
    stats: {},
  }));
  const calls = [];
  const panel = new LayerPanel({
    getLayers: () => layers,
    isEnabled: () => true,
    setEnabled: (...args) => calls.push(args),
    setLayerParams: (...args) => calls.push(args),
    hasRowControls: () => true,
    subscribeRowControls: (_id, callback) => {
      refresh = callback;
    },
    getRowControls: (id) => ({
      readout: id !== 'other',
      summary: { status: 'Loading' },
      info: 'Detailed time',
      chips: [{ id: 'config', label: 'Soft', params: { opacity: 'light' } }],
      legend: [{ label: 'Rain', color: '#abcdef' }],
      list: {
        items: [{ id: 'storm', text: 'Storm', params: { focus: true } }],
      },
    }),
  });
  try {
    panel.mount(f.container);
    for (const id of ids.slice(0, -1)) {
      const row = f.find((n) => n.dataset.layerId === id);
      assert.equal(row.children.length, 2);
      assert.ok(row.querySelector('.data-name'));
      assert.ok(row.querySelector('.data-toggle-meta'));
      for (const cls of [
        'data-toggle-chip',
        'data-count',
        'data-toggle-controls',
        'data-toggle-controls-status',
        'data-row-list',
      ])
        assert.equal(row.querySelector(`.${cls}`), null);
      row.querySelector('.data-toggle-btn').click();
    }
    assert.deepEqual(
      calls.map(([id]) => id),
      ids.slice(0, -1),
    );
    const ordinary = f.find((n) => n.dataset.layerId === 'other');
    assert.equal(
      ordinary.querySelector('.data-toggle-controls-info').textContent,
      'Detailed time',
    );
    assert.ok(ordinary.querySelector('.data-toggle-legend-item'));
    ordinary.querySelector('.data-toggle-chip').click();
    assert.deepEqual(calls.at(-1), [
      'other',
      { opacity: 'light' },
      { origin: 'user' },
    ]);
    assert.equal(typeof refresh, 'function');
  } finally {
    panel.destroy();
    globalThis.document = previousDocument;
  }
});

test('the Recent Imagery readout mounts in its rail body like the weather readout and is rebuilt or released with the panel', async () => {
  const { LayerPanel } = await import('./layerPanel.js');
  const { railFixture } = await import('./railTestFixture.mjs');
  const f = railFixture();
  const body = f.document.createElement('div');
  f.document.getElementById = (id) =>
    id === 'recent-imagery-panel-body' ? body : null;
  const previousDocument = globalThis.document;
  globalThis.document = f.document;
  const mounted = [];
  const factory = (container) => {
    const readout = {
      container,
      destroyed: false,
      destroy() {
        this.destroyed = true;
      },
    };
    mounted.push(readout);
    return readout;
  };
  const panel = new LayerPanel({
    getLayers: () => [],
    isEnabled: () => false,
    setEnabled() {},
    setLayerParams() {},
    hasRowControls: () => false,
    subscribeRowControls() {},
    getRowControls: () => null,
  });
  try {
    panel.attachRecentImagery(factory);
    assert.equal(mounted.length, 0, 'no body before the panel mounts');
    panel.mount(f.container);
    assert.equal(mounted.length, 1);
    assert.equal(mounted[0].container, body);
    panel.mount(f.container);
    assert.equal(mounted[0].destroyed, true, 'a remount rebuilds it');
    assert.equal(mounted.length, 2);
    panel.attachRecentImagery(null);
    assert.equal(mounted[1].destroyed, true);
    panel.attachRecentImagery(factory);
    assert.equal(mounted.length, 3);
    panel.destroy();
    assert.equal(mounted[2].destroyed, true);
    panel.attachRecentImagery(factory);
    assert.equal(mounted.length, 3, 'a destroyed panel mounts nothing');
  } finally {
    panel.destroy();
    globalThis.document = previousDocument;
  }
});

test('an omitted source is visibly unavailable and cannot be toggled on', async () => {
  const { LayerPanel } = await import('./layerPanel.js');
  const attrs = new Map();
  const button = {
    classList: { toggle() {} },
    dataset: {},
    setAttribute: (key, value) => attrs.set(key, value),
  };
  const layer = {
    id: 'flights',
    name: 'Flights',
    enabled: false,
    stats: {
      sourceUnavailable: true,
      status: 'unavailable',
      error: 'Data source not configured: flights',
    },
  };
  LayerPanel.prototype._syncToggleButton(button, layer);
  assert.equal(button.textContent, 'UNAVAILABLE');
  assert.equal(attrs.get('aria-disabled'), 'true');
  assert.match(button.title, /not configured/);
  LayerPanel.prototype._syncToggleButton(button, { ...layer, enabled: true });
  assert.equal(
    attrs.get('aria-disabled'),
    'false',
    'an active layer can always be switched off',
  );
});

test('row text keeps a hyphenated code whole and never starts a line with the separator', async () => {
  const { setRowText } = await import('./layerPanel.js');
  const previousDocument = globalThis.document;
  const element = () => ({
    className: '',
    textContent: '',
    children: [],
    appendChild(child) {
      this.children.push(child);
      return child;
    },
  });
  globalThis.document = { createElement: element };
  try {
    const text = (node) =>
      node.children.length
        ? node.children.map((child) => child.textContent).join('')
        : node.textContent;
    const kept = (node) =>
      node.children
        .filter((child) => child.className === 'data-keep')
        .map((child) => child.textContent);

    const name = element();
    setRowText(name, 'Локальный ADS-B');
    assert.equal(text(name), 'Локальный ADS-B');
    assert.deepEqual(kept(name), ['ADS-B']);

    const meta = element();
    setRowText(meta, 'UNAVAILABLE · NASA FIRMS · LIVE · KEY REQUIRED');
    assert.equal(text(meta), 'UNAVAILABLE · NASA FIRMS · LIVE · KEY REQUIRED');
    assert.deepEqual(kept(meta), [' ·', ' ·', ' ·']);
    assert.ok(
      meta.children.every((child) => !child.textContent.startsWith('·')),
      'the space before each dot is held to the piece it closes',
    );

    const plain = element();
    setRowText(plain, 'Satellites');
    assert.equal(plain.textContent, 'Satellites');
    assert.equal(plain.children.length, 0);

    const long = element();
    setRowText(long, 'see https-proxy-endpoint-config-x');
    assert.deepEqual(kept(long), [], 'a long hyphenated run may still wrap');
  } finally {
    globalThis.document = previousDocument;
  }
});

test('the unavailable chip may abbreviate, but its accessible name keeps the full state', async () => {
  const { LayerPanel } = await import('./layerPanel.js');
  const attrs = new Map();
  const button = {
    classList: { toggle() {} },
    dataset: {},
    setAttribute: (key, value) => attrs.set(key, value),
  };
  LayerPanel.prototype._syncToggleButton(button, {
    id: 'local-firms',
    name: 'FIRMS Active Fires',
    enabled: false,
    stats: { sourceUnavailable: true, error: 'KEY REQUIRED' },
  });
  assert.equal(button.textContent, 'UNAVAILABLE');
  assert.equal(button.dataset.feedState, 'unavailable');
  assert.match(attrs.get('aria-label'), /^Active Fires: UNAVAILABLE\./);
});

test('the Weather readout receives enabled air-quality alongside weather layers', async () => {
  const { LayerPanel } = await import('./layerPanel.js');
  const layers = ['wind', 'air-quality', 'other'].map((id) => ({
    id,
    icon: '*',
    enabled: true,
  }));
  layers.push({ id: 'weather-radar', icon: '*', enabled: false });
  const panel = new LayerPanel({
    getLayers: () => layers,
    getRowControls: (id) => ({ readout: true, summary: { label: id } }),
  });
  let entries = null;
  panel._weatherPanel = {
    update: (next) => {
      entries = next;
    },
  };
  panel._refreshWeatherPanel();
  assert.deepEqual(
    entries.map(({ id, summary }) => [id, summary.label]),
    [
      ['wind', 'wind'],
      ['air-quality', 'air-quality'],
    ],
  );
});
test('a row can carry a switch list for its networks beside its own list', async () => {
  const { LayerPanel } = await import('./layerPanel.js');
  const { railFixture } = await import('./railTestFixture.mjs');
  const f = railFixture();
  const previousDocument = globalThis.document;
  globalThis.document = f.document;
  const toggles = [];
  const layers = [
    {
      id: 'radiation',
      name: 'Radiation',
      icon: '*',
      source: 'Source',
      enabled: true,
      showInTogglePanel: true,
      stats: {},
    },
  ];
  const panel = new LayerPanel({
    getLayers: () => layers,
    isEnabled: () => true,
    setEnabled() {},
    setLayerParams() {},
    hasRowControls: () => true,
    subscribeRowControls() {},
    getRowControls: () => ({
      networks: {
        ordered: false,
        ariaLabel: 'Radiation networks',
        items: [
          {
            id: 'bfs',
            text: 'BfS ODL · 1566',
            checked: true,
            onClick: () => toggles.push(['bfs', false]),
          },
          {
            id: 'uradmonitor',
            text: 'uRADMonitor',
            checked: false,
            onClick: () => toggles.push(['uradmonitor', true]),
          },
        ],
      },
      list: {
        ordered: false,
        ariaLabel: 'Highest radiation readings in view',
        items: [{ id: 'reading-1', text: '0.31 µSv/h' }],
      },
    }),
  });
  try {
    panel.mount(f.container);
    const row = f.find((node) => node.dataset?.layerId === 'radiation');
    const networks = row.querySelector('.data-networks');
    const readings = row.querySelector('.data-row-list--sequence');
    assert.ok(networks, 'the switch list has its own container');
    assert.ok(readings, 'the readings list is still its own container');
    assert.notEqual(networks, readings);
    assert.ok(
      networks.classList.contains('switches'),
      'a list of booleans draws switches',
    );
    const off = f.find(
      (node) =>
        node.tagName === 'BUTTON' && node.dataset?.listItemId === 'uradmonitor',
      networks,
    );
    assert.equal(off.getAttribute('aria-checked'), 'false');
    off.click();
    assert.deepEqual(toggles, [['uradmonitor', true]]);
    const on = f.find(
      (node) => node.tagName === 'BUTTON' && node.dataset?.listItemId === 'bfs',
      networks,
    );
    assert.equal(on.getAttribute('aria-checked'), 'true');
  } finally {
    panel.destroy();
    globalThis.document = previousDocument;
  }
});

test('a passive boot restore repaints the settled toggle row (netmon scenario)', async () => {
  // Passive boot restoration settles a layer's visibility AFTER the panel's
  // first render: the coordinator replays persisted state through the manager
  // once registrations are sealed, so a row may already be stale the moment it
  // is written. Observed live: netmon stayed on its OFF default row while the
  // engine already had it enabled, because nothing revisited the row.
  //
  // The release valve is LayerPresentation's `visibility-settled` activity,
  // which refreshes the panel the moment the manager publishes the settle. This
  // pin drives the REAL chain — restored state → manager settle → panel repaint
  // — rather than calling refresh by hand, which is exactly how the defect
  // survived review: any test that poked the panel directly never saw the
  // wiring between the restore and the row.
  const { LayerLifecycle } = await import('../data/lifecycle.js');
  const { LayerPresentation } = await import('../app/layerPresentation.js');
  const { railFixture } = await import('./railTestFixture.mjs');

  const f = railFixture();
  const previousDocument = globalThis.document;
  globalThis.document = f.document;
  const manager = new LayerLifecycle({});
  // Shape mirrors the layer the boot coordinator replays: its enabled state
  // comes from the restore alone, so the FIRST render still shows the OFF
  // default while the engine has not yet settled.
  manager.register({
    id: 'netmon',
    name: 'Network Monitor',
    icon: '*',
    source: 'Source',
    updateInterval: 0,
    init() {},
    enable() {},
    disable() {},
    destroy() {},
    async update() {
      return true;
    },
    getStats() {
      return { count: 3, lastUpdate: Date.now() };
    },
  });
  manager.finalizeRegistrations([
    { id: 'netmon', disposition: 'enabled-only' },
  ]);

  const presentation = new LayerPresentation(manager, {
    requestRender() {},
    invalidateDetection() {},
  });
  try {
    presentation.mount(f.container);

    // First render: the row is written before the restore settles anything.
    const rowBefore = f.find((node) => node.dataset?.layerId === 'netmon');
    const buttonBefore = rowBefore.querySelector('.data-toggle-btn');
    assert.equal(
      buttonBefore.textContent,
      'OFF',
      'the row boots on the OFF default while the restore has not run',
    );
    assert.equal(buttonBefore.classList.contains('active'), false);

    // The passive boot restore replays persisted state without user input; the
    // manager settles the visibility and publishes — the row must repaint by
    // itself, from that publish alone.
    const result = await manager.restoreLayerState('netmon', { enabled: true });
    assert.equal(result.succeeded, true, `restore settled: ${result.error}`);

    const rowAfter = f.find((node) => node.dataset?.layerId === 'netmon');
    assert.ok(rowAfter, 'the repainted panel keeps the netmon row');
    const buttonAfter = rowAfter.querySelector('.data-toggle-btn');
    assert.equal(
      buttonAfter.textContent,
      'ON',
      'a settled restore repaints the toggle row with the live state',
    );
    assert.equal(buttonAfter.classList.contains('active'), true);
    assert.equal(
      buttonAfter.getAttribute('aria-label'),
      'Network Monitor: ON',
      'the accessible name carries the settled state too',
    );
  } finally {
    presentation.destroy();
    await manager.destroyAll();
    globalThis.document = previousDocument;
  }
});

test('CCTV geometry progress is loading only while its drain is active', async () => {
  const { LayerPanel, layerFeedState, isLayerLoading } = await import(
    './layerPanel.js'
  );
  assert.equal(
    isLayerLoading({ loading: { active: false, loaded: 48, total: 48 } }),
    false,
    'an inactive progress object is not a load',
  );
  assert.equal(
    layerFeedState({
      loading: { active: false, loaded: 48, total: 48 },
      count: 4000,
      lastUpdate: Date.now(),
    }),
    'nominal',
    'a settled CCTV drain reads nominal',
  );
  assert.equal(
    layerFeedState({ loading: { active: true, loaded: 4, total: 48 } }),
    'loading',
    'an active CCTV drain still reads loading',
  );
  assert.equal(isLayerLoading({ loading: true }), true);
  assert.equal(isLayerLoading({ loading: false }), false);

  const text = LayerPanel.prototype._buildMetaText.call(
    { _timeAgo: () => 'now' },
    {
      source: 'CCTV',
      stats: {
        loading: { active: false, loaded: 48, total: 48 },
        count: 4000,
        lastUpdate: Date.now(),
      },
    },
  );
  assert.doesNotMatch(text, /load|chargement/i);
});
