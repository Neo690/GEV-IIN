import assert from 'node:assert/strict';
import test from 'node:test';
import {
  APPLICATION_LAYER_METADATA,
  LOCAL_ONLY_LAYER_METADATA,
} from '../src/app/constructCatalog.js';
import { KEY_SETUP_KEYS } from '../src/keySetupCore.mjs';
import {
  LAYER_KEY_DECLARATIONS,
  deriveKeylessLayerIds,
} from '../src/app/layerKeyDeclarations.js';
import {
  KEYED_LAYERS,
  KEYLESS_CANARY_CONTRACT,
  KEYLESS_CANARY_DECISIONS,
  KEYLESS_LAYERS,
  classifyLayerOutcome,
  confirmDirectProviderOutage,
  directProviderProbeVerdict,
  isCredentialFailure,
  validateKeylessInventory,
  validateKeylessManifest,
} from './qa-keyless-live-layers.mjs';

const catalogIds = new Set(APPLICATION_LAYER_METADATA.map(({ id }) => id));
const localOnlyIds = new Set(LOCAL_ONLY_LAYER_METADATA.map(({ id }) => id));
const keyedEnvById = new Map(
  KEY_SETUP_KEYS.map(({ id, envVars }) => [id, envVars]),
);

const layer = (id) => KEYLESS_LAYERS.find((entry) => entry.id === id);
const snapshot = (overrides = {}) => ({
  exists: true,
  enabled: true,
  lifecycleState: 'enabled',
  stats: { count: 12 },
  statsError: null,
  ...overrides,
});
const classify = (id, state, options = {}) =>
  classifyLayerOutcome({ layer: layer(id), snapshot: state, ...options });

test('the keyless manifest is valid and covers the temporary live set', () => {
  const validation = validateKeylessManifest();
  assert.equal(validation.ok, true, validation.errors.join('\n'));
  assert.equal(KEYLESS_LAYERS.length, 17);
  assert.deepEqual(
    KEYLESS_LAYERS.map((entry) => entry.id),
    [
      'earthquakes',
      'emsc-seismic',
      'global-disasters',
      'satellites',
      'space-weather',
      'weather-radar',
      'weather-satellite',
      'weather-lightning',
      'weather-cyclones',
      'radio',
      'osm-places',
      'flights',
      'military',
      'fire-perimeters',
      'bikeshare',
      'gdelt',
      'insider',
    ],
  );
});

test('the keyless inventory is derived from key declarations and fully decided', () => {
  const inventory = validateKeylessInventory();
  assert.equal(inventory.ok, true, inventory.errors.join('\n'));
  assert.equal(inventory.keylessIds.length, 51);
  assert.equal(inventory.included, 17);
  assert.equal(inventory.excluded, 34);
  assert.deepEqual(
    inventory.keylessIds,
    deriveKeylessLayerIds(APPLICATION_LAYER_METADATA),
  );

  // Optional credentials keep a keyless fallback, so these stay in the
  // keyless decision inventory.
  for (const id of ['flights', 'military', 'traffic', 'street-level']) {
    assert.ok(inventory.keylessIds.includes(id), `${id} should be keyless`);
  }
  // Layers with no credential-free operating path must never be keyless.
  for (const id of [
    'local-firms',
    'conflict-events',
    'fishing-effort',
    'ais-live-vessels',
  ]) {
    assert.ok(!inventory.keylessIds.includes(id), `${id} should be keyed`);
  }

  const included = Object.entries(KEYLESS_CANARY_DECISIONS)
    .filter(([, entry]) => entry.decision === 'include')
    .map(([id]) => id)
    .sort();
  assert.deepEqual(included, KEYLESS_LAYERS.map((entry) => entry.id).sort());
  for (const entry of Object.values(KEYLESS_CANARY_DECISIONS)) {
    if (entry.decision === 'exclude') assert.ok(entry.reason);
  }
});

test('the keyless canary contract cannot silently shrink', () => {
  assert.equal(KEYLESS_CANARY_CONTRACT.includedMin, 17);
  assert.equal(KEYLESS_CANARY_CONTRACT.excludedMax, 34);

  // Moving a live layer to the exclusion column would leave the canary
  // deliberately smaller, so the contract must fail until the number is
  // changed in the same review.
  const decisions = {
    ...KEYLESS_CANARY_DECISIONS,
    earthquakes: { decision: 'exclude', reason: 'regression test' },
  };
  const manifest = KEYLESS_LAYERS.filter(({ id }) => id !== 'earthquakes');
  const inventory = validateKeylessInventory({ decisions, manifest });
  assert.equal(inventory.ok, false);
  assert.ok(
    inventory.errors.some((error) =>
      error.includes('below the contract floor'),
    ),
    inventory.errors.join('\n'),
  );
  assert.ok(
    inventory.errors.some((error) =>
      error.includes('above the contract ceiling'),
    ),
    inventory.errors.join('\n'),
  );
});

test('a new keyless layer without a canary decision fails closed', () => {
  const layers = [...APPLICATION_LAYER_METADATA, { id: 'new-keyless-layer' }];
  const inventory = validateKeylessInventory({ layers });
  assert.equal(inventory.ok, false);
  assert.ok(
    inventory.errors.some(
      (error) =>
        error.includes('new-keyless-layer') &&
        error.includes('no canary decision'),
    ),
    inventory.errors.join('\n'),
  );
});

test('declaring a required key moves a new layer out of the keyless inventory', () => {
  const layers = [...APPLICATION_LAYER_METADATA, { id: 'new-keyed-layer' }];
  const declarations = {
    ...LAYER_KEY_DECLARATIONS,
    'new-keyed-layer': { keys: ['firms'], required: true },
  };
  const inventory = validateKeylessInventory({ layers, declarations });
  assert.equal(inventory.ok, true, inventory.errors.join('\n'));
  assert.ok(!inventory.keylessIds.includes('new-keyed-layer'));
});

test('a decision for a keyed layer is rejected as stale', () => {
  const decisions = {
    ...KEYLESS_CANARY_DECISIONS,
    'local-firms': { decision: 'exclude', reason: 'stale decision' },
  };
  const inventory = validateKeylessInventory({ decisions });
  assert.equal(inventory.ok, false);
  assert.ok(
    inventory.errors.some((error) =>
      error.includes(
        'local-firms: canary decision exists for a layer that is not keyless',
      ),
    ),
    inventory.errors.join('\n'),
  );
});

test('every keyless live layer exists in the catalog and is not local-only', () => {
  for (const entry of KEYLESS_LAYERS) {
    assert.ok(
      catalogIds.has(entry.id),
      `${entry.id} is in the live canary but not in the application catalog`,
    );
    assert.ok(
      !localOnlyIds.has(entry.id),
      `${entry.id} is local-only and cannot be exercised by the live canary`,
    );
  }
});

test('the keyed manifest names only catalog layers and registry env vars', () => {
  const validation = validateKeylessManifest(KEYED_LAYERS);
  assert.equal(validation.ok, true, validation.errors.join('\n'));
  assert.deepEqual(
    KEYED_LAYERS.map((entry) => entry.id),
    ['local-firms', 'conflict-events', 'fishing-effort', 'traffic'],
  );
  for (const entry of KEYED_LAYERS) {
    assert.ok(
      catalogIds.has(entry.id),
      `${entry.id} is in the keyed canary but not in the application catalog`,
    );
    assert.ok(
      !localOnlyIds.has(entry.id),
      `${entry.id} is local-only and cannot be exercised by the keyed canary`,
    );
    assert.deepEqual(
      entry.env,
      keyedEnvById.get(entry.keyId),
      `${entry.id} must use the env vars owned by ${entry.keyId}`,
    );
    assert.ok(
      entry.externalFailure?.evidencePrefix,
      `${entry.id} must declare the provider route used to classify an outage`,
    );
  }
});

test('a keyed outage is EXTERNAL but a missing credential is not', () => {
  const firms = KEYED_LAYERS.find(({ id }) => id === 'local-firms');
  assert.ok(firms.externalFailure);

  const outage = classifyLayerOutcome({
    layer: firms,
    snapshot: snapshot({ stats: { count: 0, error: 'FIRMS HTTP 503' } }),
    evidence: [{ status: 503, url: '/api/firms?bbox=world' }],
  });
  assert.equal(outage.status, 'EXTERNAL');

  const missing = classifyLayerOutcome({
    layer: firms,
    snapshot: snapshot({ stats: { count: 0, error: 'KEY REQUIRED' } }),
    evidence: [{ status: 503, url: '/api/firms?bbox=world' }],
  });
  assert.equal(missing.status, 'FAIL');
  assert.match(missing.reason, /credential failure/);

  const noKey = classifyLayerOutcome({
    layer: firms,
    snapshot: snapshot({ stats: { count: 0, error: 'no_key' } }),
    evidence: [{ status: 503, url: '/api/firms?bbox=world' }],
  });
  assert.equal(noKey.status, 'FAIL');
  assert.ok(isCredentialFailure('Conflicts auth'));
  assert.ok(isCredentialFailure('missing-key'));
  assert.ok(!isCredentialFailure('FIRMS HTTP 503'));
});

test('the keyed traffic canary rejects simulated mode and accepts live mode', () => {
  const traffic = KEYED_LAYERS.find((entry) => entry.id === 'traffic');
  const simulated = classifyLayerOutcome({
    layer: traffic,
    snapshot: snapshot({ stats: { count: 12, mode: 'sim' } }),
  });
  assert.equal(simulated.status, 'PENDING');
  assert.match(simulated.reason, /waiting for "live"/);

  const timedOut = classifyLayerOutcome({
    layer: traffic,
    snapshot: snapshot({ stats: { count: 12, mode: 'sim' } }),
    timedOut: true,
  });
  assert.equal(timedOut.status, 'FAIL');
  assert.match(timedOut.reason, /mode is "sim", expected "live"/);

  const live = classifyLayerOutcome({
    layer: traffic,
    snapshot: snapshot({ stats: { count: 12, mode: 'live' } }),
  });
  assert.equal(live.status, 'PASS');
});

test('the manifest rejects a layer without an expectation or provider', () => {
  const broken = structuredClone(KEYLESS_LAYERS);
  delete broken[0].provider;
  broken[1].expect = { min: 0 };
  const validation = validateKeylessManifest(broken);
  assert.equal(validation.ok, false);
  assert.ok(validation.errors.some((error) => error.includes('provider')));
  assert.ok(validation.errors.some((error) => error.includes('expect.min')));
});

test('a live source with rows is a PASS', () => {
  const result = classify('earthquakes', snapshot({ stats: { count: 53 } }));
  assert.equal(result.status, 'PASS');
  assert.equal(result.count, 53);
});

test('the insider canary fails a frozen Form 4 list', () => {
  const now = Date.parse('2026-12-10T15:00:00.000Z');
  const state = (latestFiledAt) =>
    snapshot({ stats: { count: 400, latestFiledAt } });

  const fresh = classifyLayerOutcome({
    layer: layer('insider'),
    snapshot: state(now - 2 * 60 * 60 * 1000),
    now,
  });
  assert.equal(fresh.status, 'PASS');
  assert.match(fresh.reason, /newest row 2h old/);

  const stale = classifyLayerOutcome({
    layer: layer('insider'),
    snapshot: state(now - 8 * 24 * 60 * 60 * 1000),
    now,
  });
  assert.equal(stale.status, 'FAIL');
  assert.match(stale.reason, /newest row is 8d old/);
  assert.match(stale.reason, /max 7d/);

  const boundary = classifyLayerOutcome({
    layer: layer('insider'),
    snapshot: state(now - (7 * 24 + 1) * 60 * 60 * 1000),
    now,
  });
  assert.equal(boundary.status, 'FAIL');
  assert.match(boundary.reason, /newest row is 8d old/);
  assert.match(boundary.reason, /max 7d/);

  const undated = classifyLayerOutcome({
    layer: layer('insider'),
    snapshot: state(null),
    now,
  });
  assert.equal(undated.status, 'FAIL');
  assert.match(undated.reason, /no latestFiledAt/);
});

test('a Tracefour 503 is EXTERNAL for the insider feed', () => {
  const result = classifyLayerOutcome({
    layer: layer('insider'),
    snapshot: snapshot({
      stats: { count: 0, lastError: 'Insider HTTP 503' },
    }),
    evidence: [{ status: 503, url: '/api/insider' }],
  });
  assert.equal(result.status, 'EXTERNAL');
  assert.match(result.reason, /Tracefour/);
});

test('the manifest requires freshAt and maxAgeMs together', () => {
  const broken = structuredClone(KEYLESS_LAYERS);
  const insider = broken.find((entry) => entry.id === 'insider');
  delete insider.expect.maxAgeMs;
  const validation = validateKeylessManifest(broken);
  assert.equal(validation.ok, false);
  assert.ok(
    validation.errors.some((error) => error.includes('must be set together')),
    validation.errors.join('\n'),
  );
});

test('a declared empty feed is EMPTY, not FAIL', () => {
  const result = classify(
    'weather-cyclones',
    snapshot({ stats: { count: 0, empty: true, error: null } }),
  );
  assert.equal(result.status, 'EMPTY');
  assert.match(result.reason, /activeStorms/);
});

test('a lifecycle error is not masked by stale rows', () => {
  const result = classify(
    'earthquakes',
    snapshot({ lifecycleState: 'error', stats: { count: 12 } }),
  );
  assert.equal(result.status, 'FAIL');
  assert.match(result.reason, /lifecycle is error/);
});

test('an undeclared empty feed stays a FAIL', () => {
  const result = classify('earthquakes', snapshot({ stats: { count: 0 } }));
  assert.equal(result.status, 'PENDING');
  const timedOut = classify('earthquakes', snapshot({ stats: { count: 0 } }), {
    timedOut: true,
    timeoutMs: 45_000,
  });
  assert.equal(timedOut.status, 'FAIL');
  assert.match(timedOut.reason, /timed out/);
});

test('a CelesTrak 502 is an EXTERNAL failure, not an app failure', () => {
  const result = classify(
    'satellites',
    snapshot({
      stats: {
        count: 0,
        error: 'CelesTrak unreachable',
        status: 'unavailable',
      },
    }),
    {
      evidence: [
        { status: 502, url: '/api/celestrak/stations' },
        { status: 502, url: '/api/celestrak/visual' },
      ],
    },
  );
  assert.equal(result.status, 'EXTERNAL');
  assert.equal(result.evidence.length, 2);
  assert.match(result.reason, /CelesTrak/);
});

test('an EMSC 502 or CORS rejection is EXTERNAL, not an app failure', () => {
  const upstream = 'https://www.seismicportal.eu/fdsnws/event/1/query';
  const outage = classify(
    'emsc-seismic',
    snapshot({ stats: { count: 0, error: 'Failed to fetch' } }),
    { evidence: [{ status: 502, url: `${upstream}?format=json` }] },
  );
  assert.equal(outage.status, 'EXTERNAL');

  const cors = classify(
    'emsc-seismic',
    snapshot({ stats: { count: 0, error: 'Failed to fetch' } }),
    { evidence: [{ error: 'CORS blocked', url: `${upstream}?format=json` }] },
  );
  assert.equal(cors.status, 'EXTERNAL');

  const appFailure = classify(
    'emsc-seismic',
    snapshot({ stats: { count: 0, error: 'Malformed EMSC response' } }),
    { evidence: [] },
  );
  assert.equal(appFailure.status, 'FAIL');

  const wrongPath = classify(
    'emsc-seismic',
    snapshot({ stats: { count: 0, error: 'Failed to fetch' } }),
    {
      evidence: [
        {
          error: 'CORS blocked',
          url: 'https://www.seismicportal.eu/another-endpoint',
        },
      ],
    },
  );
  assert.equal(wrongPath.status, 'FAIL');
});

test('a direct-provider probe separates an outage from an app CORS regression', () => {
  assert.equal(directProviderProbeVerdict({ status: 502 }).external, true);
  assert.equal(directProviderProbeVerdict({ status: 429 }).external, true);
  assert.equal(
    directProviderProbeVerdict({ error: 'ECONNRESET' }).external,
    true,
  );
  assert.equal(
    directProviderProbeVerdict({ status: 200, allowOrigin: '*' }).external,
    false,
  );
  assert.equal(
    directProviderProbeVerdict({
      status: 200,
      allowOrigin: 'http://127.0.0.1:4173',
      appOrigin: 'http://127.0.0.1:4173',
    }).external,
    false,
  );
  assert.equal(
    directProviderProbeVerdict({ status: 200, allowOrigin: null }).external,
    true,
  );
  assert.equal(directProviderProbeVerdict({ status: 403 }).external, false);
});

test('a direct-provider probe trusts recorded 5xx and checks CORS-only failures', async () => {
  const emsc = layer('emsc-seismic');
  const upstream =
    'https://www.seismicportal.eu/fdsnws/event/1/query?format=json';
  let calls = 0;
  const answer = (status, allowOrigin) => async () => {
    calls++;
    return new Response('{}', {
      status,
      headers: allowOrigin
        ? { 'access-control-allow-origin': allowOrigin }
        : {},
    });
  };

  const recorded = await confirmDirectProviderOutage(
    emsc,
    [{ status: 502, url: upstream }],
    { fetchImpl: answer(200, '*') },
  );
  assert.equal(recorded.external, true);
  assert.equal(calls, 0, 'a recorded 5xx is trusted without a second request');

  const healthy = await confirmDirectProviderOutage(
    emsc,
    [{ error: 'CORS blocked', url: upstream }],
    { fetchImpl: answer(200, '*') },
  );
  assert.equal(healthy.external, false);
  assert.match(healthy.reason, /with CORS \*/);

  const noCors = await confirmDirectProviderOutage(
    emsc,
    [{ error: 'CORS blocked', url: upstream }],
    { fetchImpl: answer(200, null) },
  );
  assert.equal(noCors.external, true);

  const outage = await confirmDirectProviderOutage(
    emsc,
    [{ error: 'CORS blocked', url: upstream }],
    { fetchImpl: answer(502, null) },
  );
  assert.equal(outage.external, true);

  const unreachable = await confirmDirectProviderOutage(
    emsc,
    [{ error: 'CORS blocked', url: upstream }],
    {
      fetchImpl: async () => {
        throw new Error('ECONNRESET');
      },
    },
  );
  assert.equal(unreachable.external, true);
});

test('a declared external error without scoped transient evidence is a FAIL', () => {
  const result = classify(
    'satellites',
    snapshot({ stats: { count: 0, error: 'CelesTrak unreachable' } }),
    {
      evidence: [{ status: 200, url: '/api/celestrak/stations' }],
    },
  );
  assert.equal(result.status, 'FAIL');
  assert.match(
    result.reason,
    /no transient provider response or request failure/,
  );

  // A bare 500 can be the app's own proxy failure; it is not proof that the
  // upstream provider was the cause.
  const proxyFailure = classify(
    'satellites',
    snapshot({ stats: { count: 0, error: 'CelesTrak unreachable' } }),
    {
      evidence: [{ status: 500, url: '/api/celestrak/stations' }],
    },
  );
  assert.equal(proxyFailure.status, 'FAIL');
});

test('a declared 429 also counts as external evidence', () => {
  const result = classify(
    'satellites',
    snapshot({ stats: { count: 0, error: 'CelesTrak unreachable' } }),
    {
      evidence: [{ status: 429, url: '/api/celestrak/stations' }],
    },
  );
  assert.equal(result.status, 'EXTERNAL');
  assert.match(result.reason, /HTTP 429/);
});

test('a CelesTrak request failure counts as external evidence', () => {
  const result = classify(
    'satellites',
    snapshot({ stats: { count: 0, error: 'CelesTrak unreachable' } }),
    {
      evidence: [
        {
          error: 'net::ERR_TIMED_OUT',
          url: '/api/celestrak/stations',
        },
      ],
    },
  );
  assert.equal(result.status, 'EXTERNAL');
});

test('Overpass is UNCONFIGURED only when its capability probe agrees', () => {
  const state = snapshot({
    stats: { count: 0, error: 'Overpass endpoint not configured' },
  });
  const off = classify('osm-places', state, { overpassConfigured: false });
  assert.equal(off.status, 'UNCONFIGURED');
  assert.match(off.reason, /OVERPASS_UPSTREAMS/);

  const contradiction = classify('osm-places', state, {
    overpassConfigured: true,
  });
  assert.equal(contradiction.status, 'FAIL');
  assert.match(contradiction.reason, /did not confirm configured=false/);

  const unknown = classify('osm-places', state, {
    overpassConfigured: null,
  });
  assert.equal(unknown.status, 'FAIL');
  assert.match(unknown.reason, /unreachable/);
});

test('an unregistered layer or a throwing getStats is a failure', () => {
  const missing = classify('earthquakes', { exists: false });
  assert.equal(missing.status, 'MISSING');

  const thrown = classify(
    'earthquakes',
    snapshot({ stats: null, statsError: 'boom' }),
  );
  assert.equal(thrown.status, 'FAIL');
  assert.match(thrown.reason, /getStats\(\) threw/);
});
