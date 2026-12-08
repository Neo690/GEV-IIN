/**
 * Display helpers for the GDELT 2.0 event layer. Pure apart from the Cesium
 * colour values; no viewer, DOM or network access.
 * @module layers/gdelt/model
 */
import * as Cesium from 'cesium';

const QUAD_COLORS = Object.freeze({
  0: Cesium.Color.fromCssColorString('#9aa0a6'),
  1: Cesium.Color.fromCssColorString('#4dd6a8'),
  2: Cesium.Color.fromCssColorString('#4da6ff'),
  3: Cesium.Color.fromCssColorString('#ffa64d'),
  4: Cesium.Color.fromCssColorString('#ff4d4d'),
});

/** Colour an event by its CAMEO quad class (conflict first on screen). */
export function gdeltQuadColor(quadClass) {
  const quad = Number(quadClass);
  return QUAD_COLORS[quad] ?? QUAD_COLORS[0];
}

/** Relative draw size so widely reported events stay legible while zoomed out. */
export function gdeltMentionsPixelSize(mentions) {
  const count = Number(mentions);
  if (!Number.isFinite(count) || count <= 0) return 4;
  if (count < 3) return 5;
  if (count < 10) return 6;
  if (count < 50) return 8;
  return 10;
}

function numberOrNull(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function textOrNull(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text || null;
}

/**
 * Map one event's plain values to a JSON-safe analyst record. Missing fields
 * are null, never NaN or undefined.
 * @param {object|null|undefined} raw
 * @param {number} [index=0]
 * @returns {object}
 */
export function mapAnalystRecord(raw, index = 0) {
  return {
    id:
      textOrNull(raw?.stableId) ??
      textOrNull(raw?.id) ??
      `GDELT-${String(index).padStart(4, '0')}`,
    lat: numberOrNull(raw?.lat),
    lon: numberOrNull(raw?.lon),
    timeMs: numberOrNull(raw?.timeMs),
    type: textOrNull(raw?.type),
    subType: textOrNull(raw?.subType),
    eventCode: textOrNull(raw?.eventCode),
    eventRootCode: textOrNull(raw?.eventRootCode),
    quadClass: numberOrNull(raw?.quadClass),
    actors: textOrNull(raw?.actors),
    country: textOrNull(raw?.country),
    geoName: textOrNull(raw?.geoName),
    geoPrecision: textOrNull(raw?.geoPrecision),
    mentions: numberOrNull(raw?.mentions),
    sources: numberOrNull(raw?.sources),
    articles: numberOrNull(raw?.articles),
    tone: numberOrNull(raw?.tone),
    goldstein: numberOrNull(raw?.goldstein),
    provider: textOrNull(raw?.provider),
    sourceUrl: textOrNull(raw?.sourceUrl),
  };
}
