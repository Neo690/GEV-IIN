// BIKESHARE STATION HEIGHTS — ground, not a roof or the ellipsoid.
//
// Austin's terrain loads above the ellipsoid after the first station points are
// drawn. A one-shot height is therefore either buried under the settled terrain
// or, on the photoreal stack, pinned to a building roof. These cases pin the
// order of authority and the retry that moves already-rendered points.
//
// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Cesium from 'cesium';
import { createState } from './state.js';
import { createRendering, stationGroundHeight } from './rendering.js';

function makeScene({
  show = true,
  tilesLoaded = true,
  globeHeight = 121,
  sampleHeight = 120.8,
  sampleSupported = true,
} = {}) {
  return {
    globe: {
      show,
      tilesLoaded,
      getHeight: () => globeHeight,
    },
    sampleHeightSupported: sampleSupported,
    sampleHeight: () => sampleHeight,
  };
}

function makeRendering(scene, records = []) {
  const state = createState({
    services: {
      overlays: {
        setOverlayEntries() {},
        setOverlaySourceVisible() {},
        clearOverlaySource() {},
      },
    },
  });
  state._viewer = { scene };
  state._enabled = true;
  state._stationRenderMap = new Map(records);
  const rendering = createRendering({
    state,
    services: { render: { governorRequestRender() {} } },
    parts: { model: {} },
    source: {},
  });
  return { state, rendering };
}

function pointAtHeight(height) {
  return {
    position: Cesium.Cartesian3.fromDegrees(-97.7431, 30.2672, height),
  };
}

function heightOf(point) {
  return Cesium.Cartographic.fromCartesian(point.position).height;
}

test('a loaded globe uses bare terrain, not the rendered surface', () => {
  // sampleHeight can land on a roof, a bridge deck, or a station dot itself.
  assert.equal(stationGroundHeight(makeScene(), 30.2672, -97.7431), 121);
});

test('a stale globe answer loses to the rendered surface', () => {
  // Seen at Austin when tilesLoaded turned true before the coordinate's
  // terrain was usable: getHeight -2207 m, sampleHeight 121 m.
  const scene = makeScene({ globeHeight: -2207, sampleHeight: 121 });
  assert.equal(stationGroundHeight(scene, 30.2672, -97.7431), 121);
});

test('a close camera loading artifact does not beat settled terrain', () => {
  // Austin at 260 m: sampleHeight read ~10 m for every downtown station while
  // globe.getHeight already had the correct ~121 m mesh.
  const scene = makeScene({ globeHeight: 121, sampleHeight: 9.99 });
  assert.equal(stationGroundHeight(scene, 30.2672, -97.7431), 121);
});

test('a loading globe is not trusted to answer a coarse height', () => {
  // Observed at Austin before Re:Earth tiles settle: getHeight answered
  // about -2207 m while the eventual terrain was about 121 m.
  const scene = makeScene({
    tilesLoaded: false,
    globeHeight: -2207,
    sampleHeight: 2,
  });
  assert.equal(
    stationGroundHeight(scene, 30.2672, -97.7431),
    null,
    'the flat 2 m sample is not usable terrain; the caller keeps its 2 m fallback',
  );
});

test('the photoreal stack uses the rendered 3D surface', () => {
  const scene = makeScene({ show: false, globeHeight: 0, sampleHeight: 150 });
  assert.equal(stationGroundHeight(scene, 30.2672, -97.7431), 150);
});

test('a visible 3D tileset answers with an exact vertical query', () => {
  const tileset = Object.create(Cesium.Cesium3DTileset.prototype);
  tileset.show = true;
  tileset.getHeight = () => 145;
  const scene = {
    globe: { show: false, getHeight: () => 0 },
    primitives: [tileset],
    sampleHeightSupported: true,
    sampleHeight: () => 999,
  };
  assert.equal(stationGroundHeight(scene, 30.2672, -97.7431), 145);
});

test('the exact station sample wins over a neighboring mesh cell roof', () => {
  const ground = {
    cachedMeshFloor: () => 145,
    cachedGroundFloor: () => 121,
  };
  const scene = makeScene({ show: false, globeHeight: 0, sampleHeight: 121 });
  assert.equal(stationGroundHeight(scene, 30.2672, -97.7431, { ground }), 121);
});

test('a validated mesh cell rescues an unloaded exact sample', () => {
  const ground = { cachedMeshFloor: () => 138 };
  const scene = makeScene({ show: false, globeHeight: 0, sampleHeight: 2 });
  assert.equal(stationGroundHeight(scene, 30.2672, -97.7431, { ground }), 138);
});

test('sampling excludes the layer own station primitives', () => {
  let received;
  const point = {};
  const scene = {
    globe: { show: false, getHeight: () => 0 },
    sampleHeightSupported: true,
    sampleHeight(carto, excludeObjects) {
      received = excludeObjects;
      return 150;
    },
  };
  stationGroundHeight(scene, 30.2672, -97.7431, {
    excludeObjects: [point],
  });
  assert.deepEqual(received, [point]);
});

test('no surface answer is null, so the caller owns the fallback', () => {
  const scene = {
    globe: { show: true, tilesLoaded: true },
    sampleHeightSupported: false,
  };
  assert.equal(stationGroundHeight(scene, 30.2672, -97.7431), null);
});

test('a station position includes the point offset above ground', () => {
  const { rendering } = makeRendering(makeScene({ globeHeight: 121 }));
  const position = rendering.createStationPosition({
    lat: 30.2672,
    lon: -97.7431,
  });
  assert.ok(
    Math.abs(Cesium.Cartographic.fromCartesian(position).height - 123) < 1e-6,
  );
});

test('a flat photoreal sample cannot hide a warm DEM floor', () => {
  const ground = { cachedGroundFloor: () => 121 };
  const scene = makeScene({ show: false, globeHeight: 0, sampleHeight: 2 });
  assert.equal(stationGroundHeight(scene, 30.2672, -97.7431, { ground }), 121);
});

test('refresh moves points buried before terrain finished loading', () => {
  const scene = makeScene({
    tilesLoaded: false,
    globeHeight: -2207,
    sampleHeight: 2,
  });
  const point = pointAtHeight(2);
  const record = {
    point,
    lon: -97.7431,
    lat: 30.2672,
    heightM: 2,
  };
  const { rendering } = makeRendering(scene, [['austin:street', record]]);

  // The early retries keep the ellipsoid fallback, not the stale -2207 m.
  assert.equal(rendering.refreshStationHeights(), false);
  assert.ok(Math.abs(heightOf(point) - 2) < 1e-6);

  scene.globe.tilesLoaded = true;
  scene.globe.getHeight = () => 121;
  scene.sampleHeight = () => 120.8;
  assert.equal(rendering.refreshStationHeights(), true);
  assert.ok(Math.abs(heightOf(point) - 123) < 1e-6);
  assert.ok(Math.abs(record.heightM - 123) < 1e-6);

  assert.equal(
    rendering.refreshStationHeights(),
    false,
    'a settled station is not rewritten on every poll',
  );
});

test('refresh does not wait for the whole globe tileset flag', () => {
  // Cesium reports tilesLoaded false while every visible street is already
  // rendered. A plausible globe answer is usable even then.
  const scene = makeScene({
    tilesLoaded: false,
    globeHeight: 121,
    sampleHeight: 120.8,
  });
  const point = pointAtHeight(2);
  const { rendering } = makeRendering(scene, [
    ['austin:street', { point, lon: -97.7431, lat: 30.2672, heightM: 2 }],
  ]);
  assert.equal(rendering.refreshStationHeights(), true);
  assert.ok(Math.abs(heightOf(point) - 123) < 1e-6);
});

test('a photoreal refresh cannot ratchet up by sampling its own dot', () => {
  const scene = {
    globe: { show: false, getHeight: () => 0 },
    sampleHeightSupported: true,
    sampleHeight(carto, excludeObjects) {
      // Without the exclusion this is the station itself, 2 m above ground.
      return excludeObjects?.length ? 121 : 2;
    },
  };
  const point = pointAtHeight(2);
  const { rendering } = makeRendering(scene, [
    ['austin:street', { point, lon: -97.7431, lat: 30.2672, heightM: 2 }],
  ]);
  assert.equal(rendering.refreshStationHeights(), true);
  assert.ok(Math.abs(heightOf(point) - 123) < 1e-6);
  assert.equal(rendering.refreshStationHeights(), false);
  assert.ok(Math.abs(heightOf(point) - 123) < 1e-6);
});

test('refresh leaves a record without a point primitive alone', () => {
  const { rendering } = makeRendering(makeScene(), [
    ['austin:ghost', { lon: -97.7431, lat: 30.2672 }],
  ]);
  assert.equal(rendering.refreshStationHeights(), false);
});

test('a city added after the retry window restarts the refresh cycle', () => {
  const scene = makeScene();
  const state = createState({
    services: {
      overlays: {
        setOverlayEntries() {},
        setOverlaySourceVisible() {},
        clearOverlaySource() {},
      },
    },
  });
  state._viewer = { scene };
  state._enabled = true;
  state._heightRefreshAttempt = 4;
  state._pointCollection = {
    add: () => ({ position: Cesium.Cartesian3.fromDegrees(-97.7431, 30.2672) }),
  };
  const rendering = createRendering({
    state,
    services: { render: { governorRequestRender() {} } },
    parts: {
      model: {
        stationKey: (cityId, stationId) => `${cityId}:${stationId}`,
        toNonNegativeInteger: (value) => Number(value) || 0,
      },
    },
    source: {},
  });
  const station = {
    stationId: 'late',
    name: 'Late station',
    lat: 30.2672,
    lon: -97.7431,
  };
  rendering.ensureCityPoints('austin', new Map([['late', station]]));
  assert.equal(state._heightRefreshAttempt, 0);
  assert.ok(state._heightRefreshTimer);
  clearTimeout(state._heightRefreshTimer);
});
