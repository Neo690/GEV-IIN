/**
 * live-layer-manifests.mjs — the live canary's layer lists.
 *
 * These are the only inputs a dispatch filter needs, so they live in a module
 * that imports nothing but data. The workflow resolves `layers` before it
 * installs dependencies and before it can key the canary's concurrency group on
 * the result; importing the gate runner here would drag in Puppeteer and make
 * that resolution require `npm ci` first.
 *
 * qa-keyless-live-layers.mjs re-exports both lists, so the runner, the keyed
 * workflow generator and the tests keep one source of truth.
 */

/**
 * Keyed live layers. These five layers need a provider credential; the keyed
 * gate runs only the ones whose env vars are present, and a missing credential
 * is a skipped layer, never an EXTERNAL outage.
 */
export const KEYED_LAYERS = [
  {
    id: 'local-firms',
    provider: 'NASA FIRMS',
    keyId: 'firms',
    env: ['FIRMS_MAP_KEY'],
    expect: { min: 1 },
    timeoutMs: 90_000,
    externalFailure: {
      evidencePrefix: '/api/firms',
      reason:
        'NASA FIRMS can rate-limit or time out; /api/firms serves its stale cache instead of returning a fresh failure.',
    },
  },
  {
    id: 'conflict-events',
    provider: 'ACLED',
    keyId: 'acled',
    env: ['ACLED_EMAIL', 'ACLED_PASSWORD'],
    expect: { min: 1 },
    timeoutMs: 90_000,
    externalFailure: {
      evidencePrefix: '/api/conflicts',
      reason:
        'ACLED can fail upstream while the proxy is healthy; the layer then has no fresh conflict snapshot.',
    },
  },
  {
    id: 'fishing-effort',
    provider: 'Global Fishing Watch',
    keyId: 'global-fishing-watch',
    env: ['GFW_API_TOKEN'],
    expect: { min: 1 },
    // The app opens over Austin, which is inland: GFW correctly answers an
    // empty report there. Point the gate at the Gulf of Mexico so the key is
    // exercised against water where fishing effort can actually be reported.
    view: { lat: 25.5, lon: -90.0, alt: 120_000 },
    timeoutMs: 90_000,
    externalFailure: {
      evidencePrefix: '/api/fishing-effort',
      reason:
        'Global Fishing Watch can rate-limit or time out independently of the app proxy.',
    },
  },
  {
    id: 'traffic',
    provider: 'TomTom',
    keyId: 'tomtom',
    env: ['TOMTOM_API_KEY'],
    // The layer can always draw simulated traffic; only the live mode proves
    // the credential reached the server-side proxy.
    expect: { min: 1, mode: 'live' },
    view: { lat: 30.2672, lon: -97.7431, alt: 2500 },
    timeoutMs: 90_000,
    externalFailure: {
      evidencePrefix: '/api/tomtom',
      reason:
        'TomTom can rate-limit or time out; the tile proxy then has no live flow to prove the key against.',
    },
  },
  {
    id: 'ais-live-vessels',
    provider: 'AISStream',
    keyId: 'aisstream',
    env: ['AISSTREAM_API_KEY'],
    // AISStream needs a key even to open the socket, so this layer has no
    // keyless fallback to prove the credential against. Rows only arrive when
    // the upstream feed is healthy and actually delivering positions.
    expect: { min: 1 },
    timeoutMs: 90_000,
    externalFailure: {
      evidencePrefix: '/api/vessels',
      reason:
        'AISStream can rate-limit, reject the socket or stop delivering positions independently of the app proxy.',
    },
  },
];

/**
 * The gate's contract. These 15 layers were the temporary live pass; keeping
 * them in one list makes the policy for each upstream reviewable. The list is
 * an execution policy, not the inventory: validateKeylessInventory() derives
 * the full keyless candidate set from the layers' key declarations and
 * requires every candidate to have an include or exclude decision in
 * KEYLESS_CANARY_DECISIONS, which stays with the runner.
 *
 * - expect.min is the number of rows a healthy keyless source provides.
 * - externalFailure says an outage of that provider is a classified EXTERNAL
 *   outcome, not an app failure. evidencePrefix scopes the evidence to the app
 *   route that proxies that provider, or to the direct https URL of a
 *   browser-read provider; the latter is confirmed by a server-side probe
 *   before it counts.
 * - allowEmpty says a zero-row feed is legitimate only when the layer marks
 *   stats[statsFlag] true (it distinguishes "no storms" from "failed").
 * - unconfigured says the layer is opt-in, and names the capability probe that
 *   must confirm the omission before the outcome is accepted.
 * - retry says how many attempts a zero-row timeout gets. A second timeout is
 *   still a failure, and a layer error is never retried.
 */
export const KEYLESS_LAYERS = [
  {
    id: 'earthquakes',
    provider: 'USGS',
    expect: { min: 1 },
  },
  {
    id: 'emsc-seismic',
    provider: 'EMSC',
    expect: { min: 1 },
    externalFailure: {
      // This layer reads EMSC directly from the browser, so an upstream 502
      // or a response without CORS headers reaches us as "Failed to fetch".
      // Both are provider outages, not app regressions. The server-side probe
      // keeps a healthy upstream with a browser-only CORS failure red.
      evidencePrefix: 'https://www.seismicportal.eu/fdsnws/event/1/query',
      reason:
        'EMSC intermittently answers 502 or omits CORS headers; the browser then has no fresh seismic snapshot.',
    },
  },
  {
    id: 'global-disasters',
    provider: 'GDACS / EFFIS / Copernicus',
    expect: { min: 1 },
    // Run 47671909637 hit the 45 s deadline with zero rows and no layer error;
    // a later canary run returned 22 rows in 1.4 s. Retry once, but keep a
    // persistent timeout red and never retry a partial or errored snapshot.
    retry: Object.freeze({ attempts: 2, delayMs: 1_500 }),
  },
  {
    id: 'satellites',
    provider: 'CelesTrak',
    expect: { min: 1 },
    timeoutMs: 60_000,
    externalFailure: {
      evidencePrefix: '/api/celestrak/',
      reason:
        'CelesTrak regularly 502s or times out; the app surfaces "CelesTrak unreachable" and keeps its previous catalog.',
    },
  },
  {
    id: 'space-weather',
    provider: 'NOAA SWPC',
    expect: { min: 1 },
  },
  {
    id: 'weather-radar',
    provider: 'NOAA nowCOAST',
    expect: { min: 1 },
  },
  {
    id: 'weather-satellite',
    provider: 'NOAA nowCOAST',
    expect: { min: 1 },
  },
  {
    id: 'weather-lightning',
    provider: 'NOAA nowCOAST',
    expect: { min: 1 },
  },
  {
    id: 'weather-cyclones',
    provider: 'NOAA NHC / CPHC',
    expect: { min: 1 },
    allowEmpty: {
      statsFlag: 'empty',
      reason:
        'NOAA CurrentStorms.json legitimately reports activeStorms: []; the layer marks stats.empty instead of treating it as an outage.',
    },
  },
  {
    id: 'radio',
    provider: 'Radio Browser',
    expect: { min: 1 },
  },
  {
    id: 'osm-places',
    provider: 'OpenStreetMap / Overpass',
    expect: { min: 1 },
    unconfigured: {
      env: 'OVERPASS_UPSTREAMS',
      statusPath: '/api/overpass/status',
      errorPattern: 'Overpass endpoint not configured',
      reason:
        'The Overpass proxy is opt-in via OVERPASS_UPSTREAMS; with no operator upstream the layer reports unconfigured and skips the query.',
    },
  },
  {
    id: 'flights',
    provider: 'OpenSky / adsb.lol',
    expect: { min: 1 },
    // Activation awaits the layer's first update, and the proxy's bounded
    // worst case is an OAuth token (10 s) + two OpenSky attempts (2 × 10 s) +
    // the adsb.lol regional fallback (10 s). The 45 s default leaves almost no
    // margin for a transient slow upstream, so give this layer alone a larger
    // budget while keeping a persistent failure inside the canary's run time.
    timeoutMs: 60_000,
    // Enforce timeoutMs as a hard activation budget. This is opt-in so the
    // canary's other layers keep their existing timeout/retry behaviour.
    activationBudget: true,
    // This gate proves the live feed, not headless rendering. The default 3D
    // fleet makes SwiftShader spend tens of seconds loading models and stalls
    // the layer's disable path, which is unrelated to upstream health. 3D
    // rendering is intentionally not covered by this gate.
    params: Object.freeze({ models3d: false }),
  },
  {
    id: 'military',
    provider: 'adsb.lol',
    expect: { min: 1 },
  },
  {
    id: 'fire-perimeters',
    provider: 'NIFC WFIGS',
    expect: { min: 1 },
  },
  {
    id: 'bikeshare',
    provider: 'GBFS',
    expect: { min: 1 },
    timeoutMs: 60_000,
  },
];
