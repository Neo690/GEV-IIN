/**
 * Shared browser harness for the spatial QA gates.
 *
 * `qa-spatial-workspace.mjs` and `qa-spatial-tiles.mjs` boot the same Cesium
 * app, stub the building Overpass response at the fetch boundary and frame the
 * same Austin neighbourhood. The workspace gate also projects loaded building
 * roofs back to window coordinates for real mouse picking. Keeping those
 * pieces here means a boot URL, fixture stub or projection change is made once.
 */
import puppeteer from 'puppeteer';
import { chromeExecutablePath } from './qa-chrome.mjs';

const DEFAULT_BASE = 'http://localhost:4173';

/** Build the app's URL hash view, preserving the caller's key order. */
function viewHash(view) {
  return Object.entries(view)
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
}

/** Launch the browser both spatial gates drive. */
export function launchSpatialBrowser({
  headful = process.env.QA_HEADFUL === '1',
} = {}) {
  return puppeteer.launch({
    headless: !headful,
    ...(headful ? { executablePath: chromeExecutablePath() } : {}),
    args: [
      '--no-sandbox',
      '--use-gl=angle',
      headful && process.platform === 'darwin'
        ? '--use-angle=metal'
        : '--use-angle=swiftshader',
      '--enable-gpu',
      '--enable-unsafe-swiftshader',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
    ],
  });
}

/**
 * Stub only the building Overpass read, at the fetch boundary. Global Chrome
 * request interception stalls Cesium terrain workers and produces a blank globe.
 *
 * `beforeLoad` installs the stub for every document before navigation; a gate
 * that needs page state to build its payload can install it after load instead.
 */
export async function installBuildingFixture(
  page,
  payload,
  { beforeLoad = true } = {},
) {
  const install = (body) => {
    const original = window.fetch;
    window.fetch = function (input, init) {
      if (
        String(input).includes('/api/overpass') &&
        String(init?.body).includes('building')
      )
        return Promise.resolve(
          new Response(body, {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      return original.call(this, input, init);
    };
  };
  await (beforeLoad
    ? page.evaluateOnNewDocument(install, payload)
    : page.evaluate(install, payload));
}

/**
 * Open the app at a hash view and wait until the spatial workspace, the
 * loading screen and the globe's first tiles are ready.
 */
export async function bootSpatialPage(
  page,
  {
    base = process.env.QA_BASE_URL || DEFAULT_BASE,
    view,
    timeout = 90_000,
    tilesTimeout = 45_000,
  } = {},
) {
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  await page.bringToFront();
  await page.goto(`${base}/?welcome=0#${viewHash(view)}`, {
    waitUntil: 'domcontentloaded',
  });
  await page.waitForFunction(
    () =>
      window.__godsEyeView?.spatialWorkspace &&
      document.querySelector('#loading-screen')?.classList.contains('hidden'),
    { timeout },
  );
  await page.waitForFunction(
    () => window.__godsEyeView.viewer.scene.globe.tilesLoaded,
    { timeout: tilesTimeout },
  );
}

/** The spatial workspace's own diagnostics snapshot. */
export function spatialState(page) {
  return page.evaluate(() =>
    window.__godsEyeView.spatialWorkspace.diagnostics(),
  );
}

/** Frame a lon/lat from straight above, with room to draw a polygon. */
export function setOverheadCamera(page, { lon, lat, height }) {
  return page.evaluate(
    ({ lon, lat, height }) => {
      const { viewer } = window.__godsEyeView;
      const C = window.__CESIUM__;
      viewer.camera.setView({
        destination: C.Cartesian3.fromDegrees(lon, lat, height),
        orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
      });
      viewer.scene.requestRender();
    },
    { lon, lat, height },
  );
}

/** The default on-screen box the workspace gate will click inside. */
const PICK_BOUNDS = Object.freeze({
  minX: 280,
  maxX: 880,
  minY: 180,
  maxY: 680,
});

/**
 * Project loaded building roofs to window coordinates and keep only points
 * whose Cesium pick belongs to the same building. The workspace gate clicks
 * these points, so this proves real canvas picking rather than a debug setter.
 */
export function findPickableBuildings(
  page,
  { bounds = PICK_BOUNDS, limit = 2 } = {},
) {
  return page.evaluate(
    ({ minX, maxX, minY, maxY, limit }) => {
      const v = window.__godsEyeView.viewer,
        C = window.__CESIUM__,
        result = [];
      const source = v.dataSources.getByName('gev-spatial-buildings')[0];
      if (!source) return result;
      for (const e of source.entities.values) {
        if (!e.polygon) continue;
        const center = C.Cartographic.fromCartesian(
          C.BoundingSphere.fromPoints(e.polygon.hierarchy.getValue().positions)
            .center,
        );
        center.height =
          (v.scene.globe.getHeight(center) || 0) +
          e.polygon.extrudedHeight.getValue(v.clock.currentTime) +
          0.5;
        const p = C.SceneTransforms.worldToWindowCoordinates(
          v.scene,
          C.Cartesian3.fromRadians(
            center.longitude,
            center.latitude,
            center.height,
          ),
        );
        if (
          p &&
          p.x > minX &&
          p.x < maxX &&
          p.y > minY &&
          p.y < maxY &&
          v.scene.pick(p)?.id?.__gevBuildingId === e.__gevBuildingId
        )
          result.push({ x: p.x, y: p.y, id: e.__gevBuildingId });
        if (result.length === limit) break;
      }
      return result;
    },
    { ...bounds, limit },
  );
}

/** Sleep between a UI action and its settled frame. */
export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
