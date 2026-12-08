import * as Cesium from 'cesium';
import {
  DEFAULT_CAPACITY,
  POINT_SIZE_MIN,
  POINT_SIZE_MAX,
  COLOR_NEUTRAL,
  COLOR_MUTED,
  COLOR_GREEN,
  COLOR_YELLOW,
  COLOR_RED,
  POINT_HEIGHT_OFFSET_M,
  MAX_TOTAL_POINTS,
  COLOR_OUTLINE,
} from './policy.js';

/** Retry window while the terrain mesh and 3D tiles stream in. */
const HEIGHT_REFRESH_DELAYS_MS = Object.freeze([1000, 3000, 7000, 15000]);

// Every bikeshare city is on land. A terrain answer outside this range is a
// streaming artifact, not a station elevation (Austin briefly answered -2207 m).
const MIN_STATION_GROUND_M = -500;
const MAX_STATION_GROUND_M = 5000;
// A globe sample at or below this is still the unloaded flat ellipsoid, not
// usable terrain (Austin's settled streets are ~120 m above the ellipsoid).
const MIN_RENDERED_GLOBE_SAMPLE_M = 5;

function isPlausibleStationGround(height) {
  return (
    Number.isFinite(height) &&
    height >= MIN_STATION_GROUND_M &&
    height <= MAX_STATION_GROUND_M
  );
}

/** Exact vertical surface height from a visible 3D tileset, if it has one. */
function tilesetGroundHeight(scene, carto) {
  const primitives = scene?.primitives;
  const length = primitives?.length || 0;
  let best = null;
  for (let i = 0; i < length; i += 1) {
    const primitive = primitives.get ? primitives.get(i) : primitives[i];
    if (!(primitive instanceof Cesium.Cesium3DTileset)) continue;
    if (primitive.show === false) continue;
    try {
      const height = primitive.getHeight?.(carto, scene);
      if (isPlausibleStationGround(height))
        best = best === null ? height : Math.max(best, height);
    } catch {
      /* this tileset has not streamed the coordinate yet */
    }
  }
  return best;
}

/**
 * Bare-earth height under a station, in ellipsoidal metres.
 *
 * A shown globe is the terrain authority: `globe.getHeight` ignores buildings
 * and other 3D tile content, so a station at a downtown address stays on the
 * street instead of climbing a roof. Until its tiles settle, getHeight can
 * answer a coarse or nonsensical value; the rendered sample and the validated
 * floor cache are used then, and `refreshStationHeights` retries after load.
 * On the photoreal stack the globe is hidden, so the rendered 3D tile surface
 * (sampled at the station, with station dots excluded) is the authority.
 * @param {Object} scene - Cesium scene.
 * @param {number} lat
 * @param {number} lon
 * @param {Object} [options]
 * @param {Object|null} [options.ground] Validated application floor service.
 * @param {Array<Object>} [options.excludeObjects] Own station primitives.
 * @returns {number|null} Ground height, or null when nothing can answer.
 */
export function stationGroundHeight(
  scene,
  lat,
  lon,
  { ground, excludeObjects } = {},
) {
  if (!scene || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const carto = Cesium.Cartographic.fromDegrees(lon, lat);
  const globe = scene.globe;
  const globeShown = globe?.show === true;

  if (globeShown) {
    let terrain = null;
    try {
      terrain = globe.getHeight?.(carto);
    } catch {
      /* the globe has no tile at this coordinate yet */
    }
    if (isPlausibleStationGround(terrain)) return terrain;

    // While terrain streams, getHeight can be an ocean-depth artifact while
    // the rendered surface is the only real reading. Only accept a sample
    // that is clearly above the ellipsoid: a 0-2 m reading is the unloaded
    // flat globe and would keep the station on the fallback indefinitely.
    let sampled = null;
    if (scene.sampleHeightSupported) {
      try {
        sampled = scene.sampleHeight(carto, excludeObjects);
      } catch {
        /* the rendered surface is still streaming */
      }
    }
    if (
      isPlausibleStationGround(sampled) &&
      sampled > MIN_RENDERED_GLOBE_SAMPLE_M
    )
      return sampled;

    const cachedFloor = ground?.cachedGroundFloor?.(lat, lon);
    if (
      isPlausibleStationGround(cachedFloor) &&
      cachedFloor > MIN_RENDERED_GLOBE_SAMPLE_M
    )
      return cachedFloor;
    return null;
  }

  // Photoreal: the visible ground is the rendered mesh. Sample the station's
  // own coordinate first: a ~111 m mesh cell can be centered on a
  // neighboring roof, while the station itself is on the street. The cell is
  // still the fallback when the exact sample has not streamed in.
  const tilesetHeight = tilesetGroundHeight(scene, carto);
  if (tilesetHeight !== null) return tilesetHeight;

  if (scene.sampleHeightSupported) {
    try {
      const sampled = scene.sampleHeight(carto, excludeObjects);
      // A 0-5 m reading here is still the flat ellipsoid, not the photoreal
      // mesh; let the validated DEM floor answer instead of burying the dot.
      if (
        isPlausibleStationGround(sampled) &&
        sampled > MIN_RENDERED_GLOBE_SAMPLE_M
      )
        return sampled;
    } catch {
      /* the rendered surface is still streaming */
    }
  }

  const cachedMesh = ground?.cachedMeshFloor?.(lat, lon);
  if (isPlausibleStationGround(cachedMesh)) return cachedMesh;

  const cachedFloor = ground?.cachedGroundFloor?.(lat, lon);
  if (isPlausibleStationGround(cachedFloor)) return cachedFloor;

  let fallback = null;
  try {
    fallback = globe?.getHeight?.(carto);
  } catch {
    /* no photoreal tile at this coordinate yet */
  }
  if (isPlausibleStationGround(fallback)) return fallback;
  return null;
}

export function createRendering({
  state: layerState,
  services,
  parts,
  source,
}) {
  const { governorRequestRender } = services.render;

  /**
   * Resolve the effective dock capacity for a station.
   * Prefers the explicit capacity from station_information; falls back to
   * bikes+docks from status data; uses DEFAULT_CAPACITY as last resort.
   * @param {number|null} capacityFromInfo - Capacity from station_information, or null.
   * @param {Object|null} status - Station status object with bikesAvailable/docksAvailable.
   * @returns {number} Resolved capacity (always > 0).
   */

  function resolveCapacity(capacityFromInfo, status) {
    const fromInfo = parts.model.toNonNegativeInteger(capacityFromInfo);
    if (fromInfo && fromInfo > 0) return fromInfo;

    // Derive capacity from current bikes + available docks
    const bikes = parts.model.toNonNegativeInteger(status?.bikesAvailable, 0);
    const docks = parts.model.toNonNegativeInteger(status?.docksAvailable, 0);
    const derived = bikes + docks;
    if (derived > 0) return derived;

    return DEFAULT_CAPACITY;
  }

  /**
   * Map station capacity to a point pixel size using a sqrt scale.
   * Larger-capacity stations render as bigger dots; clamped to [POINT_SIZE_MIN, POINT_SIZE_MAX].
   * @param {number} capacity - Station dock capacity.
   * @returns {number} Point size in pixels.
   */

  function capacityToPixelSize(capacity) {
    const c = Math.max(1, Math.min(80, Number(capacity) || DEFAULT_CAPACITY));
    // sqrt scale so large stations don't dominate visually
    const normalized = Math.sqrt(c) / Math.sqrt(80);
    const size =
      POINT_SIZE_MIN + normalized * (POINT_SIZE_MAX - POINT_SIZE_MIN);
    return Math.max(POINT_SIZE_MIN, Math.min(POINT_SIZE_MAX, size));
  }

  /**
   * Determine the display color for a station based on its availability ratio.
   * - No status data: neutral gray.
   * - Offline (not installed/renting/returning): muted gray.
   * - >60% bikes available: green.
   * - 30-60% bikes available: yellow.
   * - <30% bikes available: red.
   * @param {Object|null} status - Station status object.
   * @param {number} capacity - Resolved station capacity.
   * @returns {Cesium.Color} Color to apply to the station point.
   */

  function statusToColor(status, capacity) {
    if (!status) return COLOR_NEUTRAL;
    if (!status.isInstalled || !status.isRenting || !status.isReturning)
      return COLOR_MUTED;

    const bikes = parts.model.toNonNegativeInteger(status.bikesAvailable);
    if (!Number.isFinite(bikes)) return COLOR_NEUTRAL;

    const cap = Math.max(1, Number(capacity) || DEFAULT_CAPACITY);
    const ratio = bikes / cap;
    if (ratio > 0.6) return COLOR_GREEN;
    if (ratio >= 0.3) return COLOR_YELLOW;
    return COLOR_RED;
  }

  /**
   * Create a Cartesian3 position for a station, terrain-clamped when possible.
   * Falls back to a fixed small height offset if terrain sampling is unsupported.
   * @param {Object} station - Station info object with lat/lon.
   * @param {Object} [heightOptions] Ground service and current exclusions.
   * @returns {Cesium.Cartesian3|null} World position, or null if coordinates are invalid.
   */

  function createStationPosition(station, heightOptions) {
    const lon = Number(station?.lon);
    const lat = Number(station?.lat);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

    const ground = stationGroundHeight(
      layerState._viewer?.scene,
      lat,
      lon,
      heightOptions || stationHeightOptions(),
    );
    const height =
      (Number.isFinite(ground) ? ground : 0) + POINT_HEIGHT_OFFSET_M;

    return Cesium.Cartesian3.fromDegrees(lon, lat, height);
  }

  /** Ground/mesh service plus every station primitive, so samples exclude
   * the layer's own dots instead of reading a dot as terrain. */
  function stationHeightOptions() {
    const excludeObjects = [];
    for (const record of layerState._stationRenderMap.values()) {
      if (record.point) excludeObjects.push(record.point);
    }
    if (layerState._selectedEntity)
      excludeObjects.push(layerState._selectedEntity);
    return { ground: services.ground || null, excludeObjects };
  }

  /** Fill the validated application floor cache for the current stations. */
  function warmStationHeights() {
    const ground = services.ground;
    if (!ground?.warmGroundFloor) return;
    ground.warmGroundFloor(
      Array.from(layerState._stationRenderMap.values(), (record) => ({
        lat: record.lat,
        lon: record.lon,
      })),
    );
  }

  /**
   * Re-place stations whose ground was not available when they were created.
   * The initial paint must stay immediate: Austin's Re:Earth terrain settles
   * roughly 120 m above the ellipsoid after the station dots already exist.
   * A one-shot fallback would leave those dots buried for the session.
   * @returns {boolean} Whether any point moved.
   */
  function refreshStationHeights() {
    const scene = layerState._viewer?.scene;
    if (!scene || !layerState._enabled) return false;
    // Sampling raw points on photoreal costs a tile prioritization per dot.
    // Let the existing budgeted mesh sampler populate validated cells first;
    // the floor lookup below then avoids those samples on later polls.
    const ground = services.ground;
    const stations = Array.from(
      layerState._stationRenderMap.values(),
      (record) => ({ lat: record.lat, lon: record.lon, point: record.point }),
    );
    if (ground?.sampleMeshFloorCells && stations.length) {
      const camera = scene.camera?.positionCartographic;
      ground.sampleMeshFloorCells(scene, stations, {
        excludeObjects: stations
          .map((station) => station.point)
          .filter(Boolean),
        viewerLat: camera ? (camera.latitude * 180) / Math.PI : undefined,
        viewerLon: camera ? (camera.longitude * 180) / Math.PI : undefined,
      });
    }
    if (ground?.warmGroundFloor) warmStationHeights();

    const heightOptions = stationHeightOptions();
    let moved = false;
    let selectedMoved = false;
    for (const record of layerState._stationRenderMap.values()) {
      if (!Number.isFinite(record.lat) || !Number.isFinite(record.lon))
        continue;
      if (!record.point) continue;
      const groundHeight = stationGroundHeight(
        scene,
        record.lat,
        record.lon,
        heightOptions,
      );
      if (!Number.isFinite(groundHeight)) continue;
      const height = groundHeight + POINT_HEIGHT_OFFSET_M;
      if (
        Number.isFinite(record.heightM) &&
        Math.abs(record.heightM - height) < 0.5
      )
        continue;
      record.point.position = Cesium.Cartesian3.fromDegrees(
        record.lon,
        record.lat,
        height,
      );
      record.heightM = height;
      moved = true;
      if (record.key === layerState._selectedKey) selectedMoved = true;
    }
    if (selectedMoved) parts.selection._repositionSelection?.();
    if (moved) governorRequestRender('bikeshare-heights');
    return moved;
  }

  /** Retry the terrain-dependent positions for a short window after load. */
  function scheduleHeightRefresh({ restart = false } = {}) {
    if (!layerState._enabled) return;
    if (restart) {
      clearTimeout(layerState._heightRefreshTimer);
      layerState._heightRefreshTimer = null;
      layerState._heightRefreshAttempt = 0;
    }
    if (layerState._heightRefreshTimer) return;
    const attempt = layerState._heightRefreshAttempt ?? 0;
    if (attempt >= HEIGHT_REFRESH_DELAYS_MS.length) return;
    layerState._heightRefreshTimer = setTimeout(() => {
      layerState._heightRefreshTimer = null;
      layerState._heightRefreshAttempt = attempt + 1;
      if (!layerState._enabled) return;
      refreshStationHeights();
      scheduleHeightRefresh();
    }, HEIGHT_REFRESH_DELAYS_MS[attempt]);
  }

  /**
   * Get or create the runtime tracking object for a city.
   * @param {string} cityId - City identifier.
   * @returns {{ stationKeys: Set<string> }} City runtime object.
   */

  function ensureCityRuntime(cityId) {
    if (layerState._cityRuntime.has(cityId))
      return layerState._cityRuntime.get(cityId);
    const runtime = { stationKeys: new Set() };
    layerState._cityRuntime.set(cityId, runtime);
    return runtime;
  }

  /**
   * Ensure point primitives exist for all stations in a city.
   * Creates new points for stations not yet rendered; skips existing ones.
   * Respects the MAX_TOTAL_POINTS global cap to prevent GPU overload.
   * @param {string} cityId - City identifier.
   * @param {Map<string, Object>} stationMap - Parsed station info map for the city.
   */

  function ensureCityPoints(cityId, stationMap) {
    // Deferred debounce/fetch completions mutate point primitives after the
    // camera settled — each commit needs one frame in idle mode. (perf wave 2 fix)
    governorRequestRender('bikeshare-points');
    const runtime = ensureCityRuntime(cityId);
    const heightOptions = stationHeightOptions();

    for (const station of stationMap.values()) {
      const key = parts.model.stationKey(cityId, station.stationId);
      if (layerState._stationRenderMap.has(key)) {
        runtime.stationKeys.add(key);
        continue;
      }

      // Enforce global point cap
      if (layerState._stationRenderMap.size >= MAX_TOTAL_POINTS) {
        if (!layerState._limitWarned) {
          layerState._limitWarned = true;
          console.warn(
            `[Data:Bikeshare] Point cap reached (${MAX_TOTAL_POINTS}).`,
          );
        }
        break;
      }

      const position = createStationPosition(station, heightOptions);
      if (!position) continue;

      // Add a point primitive with distance-based scale and translucency falloff
      const point = layerState._pointCollection.add({
        position,
        pixelSize: capacityToPixelSize(station.capacity),
        color: COLOR_NEUTRAL,
        outlineColor: COLOR_OUTLINE,
        outlineWidth: 1,
        scaleByDistance: new Cesium.NearFarScalar(200, 1.35, 130000, 0.4),
        translucencyByDistance: new Cesium.NearFarScalar(
          200,
          1.0,
          180000,
          0.15,
        ),
        disableDepthTestDistance: 2500,
        id: key,
      });

      layerState._stationRenderMap.set(key, {
        key,
        cityId,
        stationId: station.stationId,
        stationName: station.name,
        point,
        lon: Number(station.lon),
        lat: Number(station.lat),
        heightM: Cesium.Cartographic.fromCartesian(position).height,
        capacity: parts.model.toNonNegativeInteger(station.capacity),
        bikesAvailable: null,
        docksAvailable: null,
        isInstalled: station.isInstalled,
        isRenting: station.isRenting,
        isReturning: station.isReturning,
      });

      runtime.stationKeys.add(key);
      heightOptions.excludeObjects.push(point);
    }

    layerState._count = layerState._stationRenderMap.size;
    if (layerState._stationRenderMap.size) {
      warmStationHeights();
      scheduleHeightRefresh({ restart: true });
    }
  }

  /**
   * Remove all rendered point primitives for a city and clean up runtime state.
   * Also clears any active selection if it belongs to this city.
   * @param {string} cityId - City identifier to remove.
   */

  function removeCityPoints(cityId) {
    const runtime = layerState._cityRuntime.get(cityId);
    if (!runtime) return;

    // Clear selection if it belongs to the city being removed
    if (
      layerState._selectedKey &&
      runtime.stationKeys.has(layerState._selectedKey)
    ) {
      parts.selection._clearSelection();
    }

    for (const key of runtime.stationKeys) {
      const record = layerState._stationRenderMap.get(key);
      if (!record) continue;
      layerState._pointCollection.remove(record.point);
      layerState._stationRenderMap.delete(key);
    }

    layerState._cityRuntime.delete(cityId);
    layerState._count = layerState._stationRenderMap.size;
  }

  /**
   * Apply real-time status data to rendered station points for a city.
   * Updates each point's color (availability ratio) and pixel size (capacity),
   * and refreshes the render record's cached availability fields.
   * @param {string} cityId - City identifier.
   * @param {Map<string, Object>} statusMap - Parsed station status map.
   */

  function applyStatusToPoints(cityId, statusMap) {
    governorRequestRender('bikeshare-status');
    const runtime = layerState._cityRuntime.get(cityId);
    if (!runtime) return;

    for (const key of runtime.stationKeys) {
      const record = layerState._stationRenderMap.get(key);
      if (!record) continue;

      const status = statusMap.get(record.stationId) || null;
      const capacity = resolveCapacity(record.capacity, status);
      record.capacity = capacity;

      record.bikesAvailable = parts.model.toNonNegativeInteger(
        status?.bikesAvailable,
      );
      record.docksAvailable = parts.model.toNonNegativeInteger(
        status?.docksAvailable,
      );
      record.isInstalled = parts.model.normalizeGbfsBool(
        status?.isInstalled,
        true,
      );
      record.isRenting = parts.model.normalizeGbfsBool(status?.isRenting, true);
      record.isReturning = parts.model.normalizeGbfsBool(
        status?.isReturning,
        true,
      );

      // Update visual properties based on current status
      record.point.pixelSize = capacityToPixelSize(capacity);
      record.point.color = statusToColor(status, capacity);
    }
  }
  return {
    resolveCapacity,
    capacityToPixelSize,
    statusToColor,
    createStationPosition,
    refreshStationHeights,
    scheduleHeightRefresh,
    ensureCityRuntime,
    ensureCityPoints,
    removeCityPoints,
    applyStatusToPoints,
  };
}
