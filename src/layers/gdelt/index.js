import * as Cesium from 'cesium';
import { formatDate, msg, t, tn, translateKnown } from '../../i18n/index.js';
import { GDELT_CREDIT } from '../../data/dataCredits.js';
import {
  gdeltMentionsPixelSize,
  gdeltQuadColor,
  mapAnalystRecord,
} from './model.js';
import { QUAD_CLASS_LEGEND } from './records.js';
export * from './model.js';
export { createGdeltSource } from './source.js';

/** Events listed in the layer row card. */
const READOUT_LIMIT = 5;

/** Literal t() calls here are what the i18n extractor sees as the legend copy. */
function quadClassLabel(quadClass) {
  if (quadClass === 4) return t('Material conflict');
  if (quadClass === 3) return t('Verbal conflict');
  if (quadClass === 2) return t('Material cooperation');
  return t('Verbal cooperation');
}

/**
 * Own one GDELT 2.0 event display and its refresh lifecycle.
 * @param {object} options
 * @param {{getSnapshot: Function}} options.source
 */
export function createGdeltLayer({ source } = {}) {
  if (typeof source?.getSnapshot !== 'function')
    throw new TypeError('GDELT events require a snapshot source');
  let _viewer = null;
  let _request = null;
  let _dataSource = null;
  let _rows = [];
  let _lastUpdate = null;
  let _generatedAt = null;
  let _windowStart = null;
  let _windowEnd = null;
  let _lastError = null;
  let _stale = false;
  let _truncated = false;
  let _uniqueRows = 0;
  let _missingFiles = 0;
  let _totalRows = 0;
  let _dropped = 0;
  let _enabled = false;
  let _credit = null;
  let _creditShown = false;
  let rowControlsListener = null;

  const notify = () => rowControlsListener?.();

  function showCredit() {
    if (_creditShown || !_viewer?.creditDisplay?.addStaticCredit) return;
    _credit ??= new Cesium.Credit(GDELT_CREDIT.html, true);
    _viewer.creditDisplay.addStaticCredit(_credit);
    _creditShown = true;
    _viewer.scene?.requestRender?.();
  }

  function hideCredit() {
    if (!_creditShown) return;
    _viewer?.creditDisplay?.removeStaticCredit?.(_credit);
    _creditShown = false;
    _viewer?.scene?.requestRender?.();
  }

  const layer = {
    id: 'gdelt',
    name: 'GDELT events (1h)',
    icon: '📰',
    source: 'GDELT 2.0',
    updateInterval: 300000,

    init(viewer) {
      if (_viewer) throw new Error('GDELT events layer is already initialized');
      _viewer = viewer;
      _dataSource = new Cesium.CustomDataSource('gdelt');
      _dataSource.show = false;
      viewer.dataSources.add(_dataSource);
      _rows = [];
      _lastUpdate = null;
      _generatedAt = null;
      _windowStart = null;
      _windowEnd = null;
      _lastError = null;
      _stale = false;
      _truncated = false;
      _uniqueRows = 0;
      _missingFiles = 0;
      _totalRows = 0;
      _dropped = 0;
      _enabled = false;
      _creditShown = false;
      console.log('[Data:Gdelt] Initialized');
    },

    enable() {
      _enabled = true;
      if (_dataSource) _dataSource.show = true;
      showCredit();
    },

    disable() {
      _request?.abort();
      _request = null;
      _enabled = false;
      if (_dataSource) _dataSource.show = false;
      hideCredit();
    },

    async update({ force = false } = {}) {
      // A manual retry must work while the layer is off: a failed enable
      // leaves exactly that state. Only the data source is required.
      if (!_dataSource) return false;
      _request?.abort();
      const request = new AbortController();
      _request = request;
      try {
        const snapshot = await source.getSnapshot({
          signal: request.signal,
          force,
        });
        if (request.signal.aborted || _request !== request) return false;
        const rows = Array.isArray(snapshot) ? snapshot : snapshot?.rows;
        if (!Array.isArray(rows))
          throw Object.assign(new Error('Malformed GDELT snapshot'), {
            code: 'unparseable',
          });

        const nextEntities = [];
        const validRows = [];
        for (const row of rows) {
          if (
            !Number.isFinite(row?.lat) ||
            !Number.isFinite(row?.lon) ||
            Math.abs(row.lat) > 90 ||
            Math.abs(row.lon) > 180 ||
            (row.lat === 0 && row.lon === 0)
          )
            continue;
          validRows.push(row);
          const color = gdeltQuadColor(row.quadClass);
          nextEntities.push(
            new Cesium.Entity({
              id: String(row.stableId),
              position: Cesium.Cartesian3.fromDegrees(row.lon, row.lat),
              point: {
                pixelSize: gdeltMentionsPixelSize(row.mentions),
                color,
                outlineColor: color.withAlpha(0.35),
                outlineWidth: 2,
                heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
                disableDepthTestDistance: Number.POSITIVE_INFINITY,
              },
              properties: {
                lat: row.lat,
                lon: row.lon,
                timeMs: row.timeMs,
                type: row.type,
                subType: row.subType,
                actors: row.actors,
                mentions: row.mentions,
                sources: row.sources,
                articles: row.articles,
                tone: row.tone,
                goldstein: row.goldstein,
                quadClass: row.quadClass,
                country: row.country,
                geoName: row.geoName,
                geoPrecision: row.geoPrecision,
                provider: row.provider,
                sourceUrl: row.sourceUrl,
              },
            }),
          );
        }

        _dataSource.entities.removeAll();
        for (const entity of nextEntities) _dataSource.entities.add(entity);
        _rows = validRows;
        _lastUpdate = Date.now();
        _generatedAt = Number.isFinite(snapshot?.generatedAt)
          ? snapshot.generatedAt
          : _lastUpdate;
        _windowStart = Number.isFinite(snapshot?.windowStart)
          ? snapshot.windowStart
          : null;
        _windowEnd = Number.isFinite(snapshot?.windowEnd)
          ? snapshot.windowEnd
          : null;
        _lastError =
          typeof snapshot?.error === 'string' && snapshot.error
            ? snapshot.error
            : null;
        _stale = snapshot?.stale === true;
        _truncated = snapshot?.truncated === true;
        _uniqueRows = Number.isFinite(snapshot?.uniqueRows)
          ? snapshot.uniqueRows
          : rows.length;
        _missingFiles = Number.isFinite(snapshot?.missingFiles)
          ? snapshot.missingFiles
          : 0;
        _totalRows = Number.isFinite(snapshot?.totalRows)
          ? snapshot.totalRows
          : rows.length;
        _dropped = Number.isFinite(snapshot?.dropped) ? snapshot.dropped : 0;
        console.log(`[Data:Gdelt] Updated: ${_rows.length} events`);
        notify();
        return true;
      } catch (error) {
        if (request.signal.aborted || _request !== request) return false;
        console.warn('[Data:Gdelt] Fetch error:', error);
        _lastError = error?.code || msg('GDELT feed unavailable');
        notify();
        return false;
      } finally {
        if (_request === request) _request = null;
      }
    },

    /** Re-read the source now, bypassing the proxy's snapshot cache. */
    refresh() {
      return this.update({ force: true });
    },

    destroy(viewer = _viewer) {
      _request?.abort();
      _request = null;
      hideCredit();
      _credit = null;
      _viewer = null;
      _enabled = false;
      _rows = [];
      _lastUpdate = null;
      _generatedAt = null;
      _windowStart = null;
      _windowEnd = null;
      _lastError = null;
      _stale = false;
      _truncated = false;
      _uniqueRows = 0;
      _missingFiles = 0;
      _totalRows = 0;
      _dropped = 0;
      rowControlsListener = null;
      if (_dataSource) {
        viewer?.dataSources.remove(_dataSource, true);
        _dataSource = null;
      }
    },

    /**
     * Events by reach (mentions), then recency, as list items shared by the
     * layer row.
     */
    getRecentEvents(limit = 50) {
      const count = Number.isFinite(limit)
        ? Math.max(1, Math.floor(limit))
        : 50;
      const sorted = _rows
        .slice()
        .sort(
          (left, right) =>
            (right.mentions ?? 0) - (left.mentions ?? 0) ||
            (right.timeMs ?? 0) - (left.timeMs ?? 0) ||
            String(left.stableId).localeCompare(String(right.stableId)),
        );
      const itemFor = (row, index) => {
        const date = Number.isFinite(row.timeMs)
          ? formatDate(row.timeMs, {
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
              timeZone: 'UTC',
            })
          : null;
        return {
          id: row.stableId,
          ordinal: index + 1,
          lead: tn(row.mentions ?? 0, '{count} mention', '{count} mentions'),
          text: [translateKnown(row.type), row.country]
            .filter(Boolean)
            .join(' · '),
          details: [date, row.actors].filter(Boolean).join(' · '),
          date,
          actors: row.actors ?? null,
          accent: gdeltQuadColor(row.quadClass).toCssColorString(),
        };
      };
      return sorted.slice(0, count).map(itemFor);
    },

    /** Last proxy error code, or null after a clean read. */
    getLastError() {
      return _lastError;
    },

    getRowControls() {
      const count = _rows.length;
      const truncatedText =
        _truncated && _uniqueRows > count
          ? t('Top {shown} of {total}', {
              shown: count,
              total: _uniqueRows,
            })
          : null;
      const statusText = _lastError
        ? msg('GDELT feed unavailable')
        : (truncatedText ?? tn(count, '{count} event', '{count} events'));
      const coverage = [];
      if (_missingFiles > 0)
        coverage.push(
          tn(_missingFiles, '{count} file missing', '{count} files missing'),
        );
      if (_stale) coverage.push(msg('Cached'));
      const suffix = coverage.length ? ` · ${coverage.join(' · ')}` : '';
      return {
        info: `GDELT 2.0 · ${t('Last hour')} · ${statusText}${suffix}`,
        legend: QUAD_CLASS_LEGEND.map((quadClass) => ({
          color: gdeltQuadColor(quadClass).toCssColorString(),
          label: quadClassLabel(quadClass),
        })),
        legendCategorical: true,
        list: {
          ariaLabel: t('Latest GDELT events'),
          items: this.getRecentEvents(READOUT_LIMIT),
        },
      };
    },

    setRowControlsListener(listener) {
      rowControlsListener = typeof listener === 'function' ? listener : null;
    },

    getStats() {
      return {
        count: _rows.length,
        lastUpdate: _lastUpdate,
        generatedAt: _generatedAt,
        windowStart: _windowStart,
        windowEnd: _windowEnd,
        lastError: _lastError,
        stale: _stale,
        truncated: _truncated,
        uniqueRows: _uniqueRows,
        missingFiles: _missingFiles,
        totalRows: _totalRows,
        dropped: _dropped,
      };
    },

    /** Snapshot displayed events as JSON-safe analyst records. */
    getAnalystRecords(maxCount = 2000) {
      if (!_dataSource || !_dataSource.show) return [];
      const limit = Number.isFinite(maxCount)
        ? Math.max(1, Math.floor(maxCount))
        : 2000;
      return _rows
        .slice(0, limit)
        .map((row, index) => mapAnalystRecord(row, index));
    },

    getState() {
      return {
        id: layer.id,
        enabled: _enabled,
        count: _rows.length,
        lastUpdate: _lastUpdate,
        generatedAt: _generatedAt,
        windowStart: _windowStart,
        windowEnd: _windowEnd,
        lastError: _lastError,
        stale: _stale,
        truncated: _truncated,
        uniqueRows: _uniqueRows,
        missingFiles: _missingFiles,
        totalRows: _totalRows,
        dropped: _dropped,
      };
    },
  };

  return layer;
}
