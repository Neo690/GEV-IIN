import { openSkyProxy } from './aircraft/opensky.js';
import { celestrakProxy, rocketLaunchesProxy } from './space.js';
import { satelliteCatalogueProxy } from './satelliteCatalogue.js';
import { n2yoProxy } from './n2yo.js';
import { spaceTrackProxy } from './spacetrack.js';
import { fishingEffortProxy } from './fishingEffort.js';
import { tomtomProxy } from './traffic.js';
import { firmsProxy } from './firms.js';
import { terrainHeightsProxy } from './terrain.js';
import { adsbdbProxy } from './aircraft/enrichment.js';
import { overpassProxy } from './overpass.js';
import { militaryInstallationsProxy } from './military-installations.js';
import { regionalBriefProxy } from './regional/briefing.js';
import { geocodeProxy, NOMINATIM_CACHE_DIR } from './regional/place.js';
import { weatherEffectsProxy } from './regional/weather-effects.js';
import { cctvProxy } from './cctv.js';
import { cameraAdvisoriesProxy } from './cameraAdvisories.js';
import { alprProxy } from './alpr.js';
import { faceProxy } from './face.js';
import { defaultSourceRoot } from './common/source-root.js';
import { radioBrowserProxy } from './radio.js';
import { gbfsProxy } from './gbfs.js';
import { localReceiversProxy } from './local-receivers.js';
import { aiscastProxy } from './vessels/aiscast.js';
import { transitProxy } from './transit.js';
import { railwayBoardProxy } from './rail.js';
import { upstreamRelayProxy } from './upstream.js';
import { militaryProxy } from './aircraft/military.js';
import { aisLiveProxy } from './vessels/ais-live.js';
import { trackBackfillProxies } from './aircraft/tracks.js';
import { openAiRealtimeProxy } from './openai.js';
import { geminiLiveProxy } from './gemini.js';
import { googlePlacesContextProxy } from './places.js';
import { mapillaryProxy } from './mapillary.js';
import { keySetupEndpoint } from '../standalone/key-setup.js';
import { weatherProxy } from './weather.js';
import { firePerimetersProxy } from './firePerimeters.js';
import { gnssIntegrityProxy } from './gnssIntegrity.js';
import { radiationProxy } from './radiation.js';
import { spaceWeatherProxy } from './spaceWeather.js';
import { ghostMapsProxy } from './ghostMaps.js';
import { cycloneProxy } from './cyclones.js';
import { windProxy } from './wind.js';
import { iotSensorsProxy } from './iotSensors.js';
import { netMonProxy } from './netmon.js';
import { cellTowersProxy } from './cellTowers.js';
import { copernicusEmsProxy } from './copernicusEms.js';
import { conflictsProxy } from './conflicts.js';
import { gdeltProxy } from './gdelt.js';
import { insiderProxy } from './insider.js';
import { valyuEventsProxy } from './valyu.js';

/**
 * Construct the local provider plugins in their established order.
 * `realtime` configures OpenAI; `gemini` explicitly opts into Gemini Live.
 */
function localProviderPlugins({ realtime, gemini } = {}) {
  // Built before the list so the plate reader can be handed the catalogue it
  // must read frames from, rather than reaching into another module's state.
  const cctv = cctvProxy({ sourceRoot: defaultSourceRoot });
  return [
    openSkyProxy(),
    celestrakProxy(),
    satelliteCatalogueProxy(),
    n2yoProxy(),
    spaceTrackProxy(),
    fishingEffortProxy(),
    tomtomProxy(),
    firmsProxy(),
    rocketLaunchesProxy(),
    terrainHeightsProxy(),
    adsbdbProxy(),
    overpassProxy(),
    militaryInstallationsProxy(),
    cellTowersProxy(),
    iotSensorsProxy(),
    netMonProxy(),
    // Copernicus EMS sends no CORS headers; this route fronts the first
    // activations page for the disasters layer.
    copernicusEmsProxy(),
    // ACLED is keyed and sends no CORS headers; this route is the only way the
    // browser reads conflict events. Without ACLED credentials it answers
    // `no_key` — there is no keyless fallback.
    conflictsProxy(),
    // GDELT 2.0 publishes 15-minute event archives; this route owns the ZIP
    // read, deduplication and the short cache the browser cannot do itself.
    gdeltProxy(),
    // EDGAR demands a declared User-Agent and sends no CORS headers; the route
    // answers prepared Form 4 rows so the browser never talks to sec.gov.
    insiderProxy(),
    // Optional keymetered OSINT search relay (Valyu). Keyless installs get a
    // clean 503 from the route itself; it costs nothing to mount.
    valyuEventsProxy(),
    regionalBriefProxy(),
    geocodeProxy({ storageDir: NOMINATIM_CACHE_DIR }),
    weatherEffectsProxy(),
    cctv,
    // Joined to the same catalogue, and to public advisory metadata only: this
    // route never opens a camera's own stream or frame URL.
    cameraAdvisoriesProxy({ getCatalog: cctv.getSources }),
    alprProxy({ cctv, warm: true }),
    // Same conversation with the same catalogue: the face route reads only
    // cameras this server already serves, like the plate reader above it.
    faceProxy({ cctv }),
    radioBrowserProxy(),
    gbfsProxy(),
    localReceiversProxy(),
    // The operator's own aiscast feed is an extra source on top of the
    // resident ais-live feeder; it must be mounted first so landing exactly
    // on the aiscast path wins the `/api/vessels` prefix below.
    aiscastProxy(),
    transitProxy(),
    railwayBoardProxy(),
    // The standalone shell reads feeds through this relay; the server-side
    // proxies above stay the browser's path.
    upstreamRelayProxy(),
    militaryProxy(),
    aisLiveProxy(),
    trackBackfillProxies(),
    openAiRealtimeProxy({ realtime }),
    ...(gemini ? [geminiLiveProxy({ realtime: gemini })] : []),
    googlePlacesContextProxy(),
    windProxy(),
    weatherProxy(),
    cycloneProxy(),
    mapillaryProxy(),
    firePerimetersProxy(),
    gnssIntegrityProxy(),
    radiationProxy(),
    spaceWeatherProxy(),
    ghostMapsProxy(),
    keySetupEndpoint(),
  ];
}

export { localProviderPlugins };

export {
  CCTV_FRAME_FETCH_TIMEOUT_MS,
  fetchCctvImageFromUpstream,
} from './cctv.js';
export {
  createRadioProxyMiddleware,
  isPublicRadioAddress,
  normalizeRadioBrowserStation,
  publicRadioStation,
  publicRadioHttpsUrl,
} from './radio.js';
export { LL2_CACHE_TTL_MS, launchLibraryRequestHeaders } from './space.js';
export { googlePlacesContextProxy } from './places.js';
export { googleServerApiKey } from './places.js';
export { keylessGooglePlacesResponse } from './places.js';
export { keylessGoogleGeocodeResponse } from './places.js';
export { validateGeocodeAddress } from './places.js';
export { geocodeBounds } from './places.js';
export { adsbLolFallbackAnchor } from './aircraft/opensky.js';
export { readResponseTextCapped } from './common/http.js';
export { readResponseJsonCapped } from './common/http.js';
export { coalesceProxyRequest } from './common/http.js';
export { requiredFiniteQueryNumber } from './common/query.js';
export { isOverpassBoundaryQuery } from './overpass/query.js';
export { simplifyOverpassPayloadBody } from './overpass/geometry.js';
export { readOverpassDisk } from './overpass/cache.js';
export { resolveOverpassPreflight } from './overpass/cache.js';
export { overpassPayloadIsData } from './overpass/transport.js';
export { fetchOverpassPayload } from './overpass/transport.js';
export { openAiRealtimeProxy } from './openai.js';
export { MILITARY_INSTALLATION_ELEMENT_CAP } from './military-installations/constants.js';
export { quantizeMilitaryInstallationBox } from './military-installations/query.js';
export { militaryInstallationCacheKey } from './military-installations/query.js';
export { resolveMilitaryInstallationTier } from './military-installations/cache.js';
export { migrateMilitaryInstallationEntry } from './military-installations/cache.js';
export { militaryInstallationDiskFresh } from './military-installations/cache.js';
export { militaryInstallationDiskPath } from './military-installations/cache.js';
export { readMilitaryInstallationDisk } from './military-installations/cache.js';
export { writeMilitaryInstallationDisk } from './military-installations/cache.js';
export { validMilitaryInstallationBox } from './military-installations/query.js';
export { militaryInstallationFailureReason } from './military-installations/query.js';
export { validRegionalPoint } from './regional/query.js';
export { regionalBriefHasAnySource } from './regional/briefing.js';
