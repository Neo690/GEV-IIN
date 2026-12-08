import * as Cesium from 'cesium';

/**
 * Per-layer data attribution registered into Cesium's credit display.
 *
 * Legal requirement (see DATA_SOURCES.md, findings H10/H11 in
 * docs/pre-ship-audit-2026-07-01.md): every third-party data layer this app can
 * display carries its own license and required attribution — ODbL (OSM
 * datacenters/dams, adsb.lol, Overpass roads), CC BY-NC-SA (TeleGeography
 * cables), NASA FIRMS, CelesTrak, USGS, City of Austin, Fintraffic (CC BY 4.0),
 * The MIT code license does NOT cover this data.
 *
 * These credits are registered ONCE at init as STATIC credits with
 * showOnScreen=false, so they live in the expandable bottom-left "Data
 * attribution" lightbox (Cesium's credit popover) rather than cluttering the
 * on-globe line. Always-present is intentional and reversible: the lightbox is
 * the app's canonical attribution surface and DATA_SOURCES.md is the
 * machine-readable index. Strings are copied verbatim from DATA_SOURCES.md — if
 * you add a data source, add it there AND here.
 */

/**
 * Attribution entries. `html` is the credit markup; keep it minimal and
 * link out where DATA_SOURCES.md provides a canonical URL. Order roughly
 * follows DATA_SOURCES.md (live sources, then bundled snapshots).
 * @type {{ key: string, html: string }[]}
 */
export const OSM_CREDIT = {
  key: 'openstreetmap',
  html: 'Map and place data <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a> (<a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noopener">ODbL</a>)',
};
export const OPENMAPTILES_CREDIT = {
  key: 'openfreemap',
  html: 'Vector tiles: <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://openmaptiles.org" target="_blank" rel="noopener">OpenMapTiles</a>',
};
/** ACLED requires its full name and a link wherever its events are shown. */
export const ACLED_CREDIT = {
  key: 'acled',
  html:
    'Data: ACLED (Armed Conflict Location &amp; Event Data) · ' +
    '<a href="https://acleddata.com" target="_blank" rel="noopener">acleddata.com</a>',
};
/** GDELT supplies cockpit fallback headlines and the GDELT 2.0 events layer. */
export const GDELT_CREDIT = {
  key: 'gdelt',
  html:
    'Cockpit regional headlines &amp; GDELT 2.0 events: ' +
    '<a href="https://www.gdeltproject.org/about.html" target="_blank" rel="noopener">GDELT Project</a> ' +
    '(location-matched article links and geocoded event records; publisher terms apply)',
};

const osmDisplays = new WeakMap();

function updateOsmDisplay(viewer, state) {
  const osm = state.owners.size > 0;
  let tiles = false;
  for (const usesTiles of state.owners.values()) tiles ||= usesTiles;
  for (const [key, visible] of [
    ['osm', osm],
    ['tiles', tiles],
  ]) {
    if (state[key].visible === visible) continue;
    state[key].visible = visible;
    viewer.creditDisplay[visible ? 'addStaticCredit' : 'removeStaticCredit'](
      state[key].credit,
    );
    viewer.scene?.requestRender?.();
  }
}

/** Keep one short inline credit while an OSM display owner has visible data. */
export function showOsmCredit(viewer, owner, { openMapTiles = false } = {}) {
  if (!viewer?.creditDisplay?.addStaticCredit || !owner) return false;
  let state = osmDisplays.get(viewer);
  if (!state) {
    state = {
      owners: new Map(),
      osm: {
        visible: false,
        credit: new Cesium.Credit(
          '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>',
          true,
        ),
      },
      tiles: {
        visible: false,
        credit: new Cesium.Credit(
          '<a href="https://openmaptiles.org" target="_blank" rel="noopener">© OpenMapTiles</a>',
          true,
        ),
      },
    };
    osmDisplays.set(viewer, state);
  }
  if (state.owners.get(owner) === openMapTiles) return false;
  state.owners.set(owner, openMapTiles);
  updateOsmDisplay(viewer, state);
  return true;
}

/** Release only this owner's credit; other displayed OSM sources retain theirs. */
export function hideOsmCredit(viewer, owner) {
  const state = osmDisplays.get(viewer);
  if (!state?.owners.delete(owner)) return false;
  updateOsmDisplay(viewer, state);
  return true;
}

/** NYC DOT asks every application that uses its data to carry this
 * disclaimer verbatim (nyc.gov/html/dot/html/about/datafeeds.shtml). */
export const NYC_DOT_DISCLAIMER =
  'This application may contain and/or utilize information which was originally compiled by the New York City Department of Transportation (NYC DOT) for governmental purposes; the information may subsequently been modified by entity/entities other than NYC DOT. ' +
  'NYC DOT and the City of New York make no representation as to the accuracy or usefulness of the information provided by this application or the information&#39;s suitability for any purpose and disclaim any liability for omissions or errors that may be contained therein. ' +
  'The public is advised to observe posted signage for compliance with applicable laws and regulations.';

export const DATA_CREDITS = [
  // ── Live sources ────────────────────────────────────────────────
  {
    key: 'opensky',
    html:
      'Flights: OpenSky Network — Schäfer et al., ' +
      '“Bringing Up OpenSky”, IPSN 2014 · ' +
      '<a href="https://opensky-network.org" target="_blank" rel="noopener">opensky-network.org</a> ' +
      '(non-commercial)',
  },
  {
    key: 'adsblol',
    html:
      'Military flights, aircraft traces, bounded regional flight fallback &amp; GNSS navigation integrity: ' +
      '<a href="https://adsb.lol" target="_blank" rel="noopener">adsb.lol</a> ' +
      '(ODbL 1.0)',
  },
  // ADS-B Exchange stays out of this list on purpose: it is read only when an
  // operator sets ADSBX_API_KEY of their own, so a permanent credit would name
  // a source most installs never contact. DATA_SOURCES.md records its terms;
  // its source row in the Layers panel names it while it is configured.
  {
    key: 'adsbfi',
    html:
      'Military flights (second receiver network, merged by ICAO24): ' +
      '<a href="https://adsb.fi" target="_blank" rel="noopener">adsb.fi</a> ' +
      '(personal, non-commercial use)',
  },
  {
    key: 'adsbdb',
    html:
      'Aircraft type, registration &amp; flight routes: ' +
      '<a href="https://www.adsbdb.com" target="_blank" rel="noopener">adsbdb</a> ' +
      '· aircraft data from PlaneBase · ICAO-to-N-number conversion by ' +
      'Guillaume Michel · route data is the work of ' +
      'David Taylor, Edinburgh, and Jim Mason, Glasgow, and may not be ' +
      'copied, published, or incorporated into other databases without the ' +
      'explicit permission of David J Taylor, Edinburgh',
  },
  ACLED_CREDIT,
  {
    key: 'aisstream',
    html:
      'Live vessels (AIS): ' +
      '<a href="https://aisstream.io" target="_blank" rel="noopener">AISStream.io</a>',
  },
  {
    key: 'aiscast',
    html:
      'Vessels (second feed, merged by MMSI, only when you configure it): ' +
      'your own <a href="https://github.com/openwatersio/aiscast" target="_blank" rel="noopener">aiscast</a> ' +
      '(Open Waters AIS) ingester — data terms follow the upstream sources you feed it.',
  },
  {
    key: 'celestrak',
    html:
      'Satellites (TLEs): CelesTrak ' +
      '(<a href="https://celestrak.org" target="_blank" rel="noopener">celestrak.org</a>), ' +
      'Dr. T.S. Kelso. Orbit changes are inferred by diffing successive element sets; ' +
      'they are not confirmed manoeuvres.',
  },
  {
    key: 'tle-catalogue',
    html:
      'Satellite Watch catalogue: keyless TLE API by ' +
      '<a href="https://tle.ivanstanojevic.me" target="_blank" rel="noopener">Ivan Stanojević</a> ' +
      '(public element sets, refreshed upstream).',
  },
  {
    key: 'space-track',
    html:
      'Satellite Watch (official element sets and conjunctions): ' +
      '<a href="https://www.space-track.org" target="_blank" rel="noopener">Space-Track.org</a> ' +
      '(US Space Force, 18th Space Defense Squadron), read with the operator’s own ' +
      'account and cached inside the usage limits it publishes. Conjunction positions ' +
      'are the primary object at TCA, propagated from its own element set — not a ' +
      'confirmed miss distance.',
  },
  {
    key: 'n2yo',
    html:
      'Satellite Watch (N2YO source): ' +
      '<a href="https://www.n2yo.com/api/" target="_blank" rel="noopener">N2YO.com</a> ' +
      'satellite API, read through this app’s own route with the operator’s key held ' +
      'server-side; positions are N2YO’s answers, not a re-served dataset.',
  },
  {
    key: 'launch-library-2',
    html:
      'Space mission launch, payload &amp; recovery metadata: ' +
      '<a href="https://ll.thespacedevs.com/docs/" target="_blank" rel="noopener">Launch Library 2 — The Space Devs</a> ' +
      '(API documentation and rate limits)',
  },
  {
    key: 'usgs',
    html: 'Earthquakes: Data courtesy of the U.S. Geological Survey',
  },
  {
    key: 'emsc',
    html:
      'European/Mediterranean earthquakes: ' +
      '<a href="https://www.seismicportal.eu" target="_blank" rel="noopener">EMSC SeismicPortal</a> ' +
      '(FDSN event service) — data licensed under ' +
      '<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>',
  },
  {
    key: 'gdacs-ems-effis',
    html:
      'Global disasters: ' +
      '<a href="https://www.gdacs.org" target="_blank" rel="noopener">GDACS</a> multi-hazard alerts (public domain, ' +
      'GDACS/EC-JRC) · ' +
      '<a href="https://mapping.emergency.copernicus.eu/" target="_blank" rel="noopener">Copernicus EMS</a> ' +
      'Rapid Mapping activations · ' +
      '<a href="https://portal.effis.emergency.copernicus.eu/" target="_blank" rel="noopener">EFFIS</a> ' +
      'burnt-area perimeters (Copernicus/EU public data)',
  },
  {
    key: 'nasa-gibs',
    html:
      'Recent imagery: We acknowledge the use of imagery provided by services from ' +
      "NASA's Global Imagery Browse Services (GIBS), part of NASA's Earth Science " +
      'Data and Information System (ESDIS). ' +
      '<a href="https://gibs.earthdata.nasa.gov" target="_blank" rel="noopener">gibs.earthdata.nasa.gov</a> · ' +
      '<a href="https://lpdaac.usgs.gov/products/hlss30v002/" target="_blank" rel="noopener">HLS product page</a>',
  },
  {
    key: 'wfigs',
    html:
      'Wildfire perimeters: ' +
      '<a href="https://data-nifc.opendata.arcgis.com/" target="_blank" rel="noopener">National Interagency Fire Center (WFIGS)</a>' +
      ' · Incident information: ' +
      '<a href="https://inciweb.wildfire.gov/" target="_blank" rel="noopener">InciWeb</a>',
  },
  OSM_CREDIT,
  OPENMAPTILES_CREDIT,
  {
    key: 'eccc-aqhi',
    html:
      'Air quality (AQHI): Environment and Climate Change Canada — MSC GeoMet ' +
      '(<a href="https://eccc-msc.github.io/open-data/" target="_blank" rel="noopener">eccc-msc.github.io/open-data</a>) ' +
      '· <a href="https://eccc-msc.github.io/open-data/licence/readme_en/" target="_blank" rel="noopener">ECCC Data Servers End-use Licence</a>',
  },
  {
    key: 'overture-military-names',
    html: 'Military area names: <a href="https://overturemaps.org" target="_blank" rel="noopener">Overture Maps Foundation</a> (ODbL)',
  },
  {
    key: 'photon-geocoder',
    html: 'Keyless place search: <a href="https://photon.komoot.io" target="_blank" rel="noopener">Photon</a> (komoot)',
  },
  {
    key: 'open-meteo',
    html:
      'Cockpit current conditions: ' +
      '<a href="https://open-meteo.com/en/licence" target="_blank" rel="noopener">Weather data by Open-Meteo.com</a> ' +
      '(CC BY 4.0)',
  },
  {
    key: 'google-news-rss',
    html:
      'Cockpit regional headlines: ' +
      '<a href="https://policies.google.com/terms" target="_blank" rel="noopener">Google News RSS</a> ' +
      '(location-matched article links; publisher terms apply)',
  },
  GDELT_CREDIT,
  {
    key: 'austin-cctv',
    html:
      'CCTV cameras &amp; frames: City of Austin, TX — ' +
      '<a href="https://data.austintexas.gov" target="_blank" rel="noopener">data.austintexas.gov</a>',
  },
  {
    key: 'txdot-cctv',
    html:
      'CCTV cameras &amp; frames (Texas): ' +
      '<a href="https://its.txdot.gov/" target="_blank" rel="noopener">Texas Department of Transportation</a> (courtesy)',
  },
  {
    key: 'deldot-cctv',
    html: 'CCTV live video (Delaware): <a href="https://deldot.gov/map/" target="_blank" rel="noopener">DelDOT — Delaware Department of Transportation</a>',
  },
  {
    key: 'caltrans-cctv',
    html:
      'CCTV cameras &amp; frames (California): Caltrans — ' +
      '<a href="https://cwwp2.dot.ca.gov/" target="_blank" rel="noopener">cwwp2.dot.ca.gov</a>',
  },
  {
    key: 'tfl-cctv',
    html:
      'CCTV cameras &amp; frames (London): ' +
      '<a href="https://tfl.gov.uk/info-for/open-data-users/" target="_blank" rel="noopener">Powered by TfL Open Data</a>. ' +
      'Contains OS data © Crown copyright and database rights.',
  },
  {
    key: 'ontario-511-cctv',
    html:
      'CCTV cameras &amp; frames (Ontario): ' +
      '<a href="https://511on.ca/" target="_blank" rel="noopener">Ontario 511</a> ' +
      '(<a href="https://www.ontario.ca/page/open-government-licence-ontario" target="_blank" rel="noopener">Open Government Licence - Ontario</a>) ' +
      '· provided as is, without warranty; actual road conditions may differ',
  },
  {
    key: 'fintraffic-cctv',
    html:
      'CCTV cameras &amp; frames (Finland): Fintraffic / ' +
      '<a href="https://www.digitraffic.fi/en/" target="_blank" rel="noopener">digitraffic.fi</a>, ' +
      'license CC BY 4.0',
  },
  {
    key: 'lithuania-cctv',
    html:
      // Opt-in: the camera endpoints are the eismoinfo.lt website backend, not
      // among the services Via Lietuva's open-data statement lists (its
      // conditions: attribution, reuse on the same terms).
      'Road-camera stills (Lithuania, when enabled): ' +
      '<a href="https://eismoinfo.lt/" target="_blank" rel="noopener">Via Lietuva / Eismoinfo</a>; periodically updated images',
  },
  {
    key: 'taiwan-cctv',
    html:
      'Freeway camera stills (Taiwan): ' +
      '<a href="https://www.freeway.gov.tw/" target="_blank" rel="noopener">Freeway Bureau, MOTC</a>, ' +
      'CCTV static data (MOTC 2.0), released under the ' +
      '<a href="https://data.gov.tw/license" target="_blank" rel="noopener">Open Government Data License, Taiwan (Version 1.0)</a>',
  },
  {
    key: 'calgary-cctv',
    html:
      'Traffic cameras (Calgary): contains information licensed under the ' +
      '<a href="https://data.calgary.ca/stories/s/Open-Calgary-Terms-of-Use/u45n-7awa" target="_blank" rel="noopener">Open Government Licence – City of Calgary</a>',
  },
  {
    key: 'alberta-511-cctv',
    html:
      'CCTV cameras &amp; frames (Alberta): ' +
      '<a href="https://511.alberta.ca/" target="_blank" rel="noopener">511 Alberta</a>, ' +
      'Alberta Transportation — Government of Alberta',
  },
  {
    key: 'georgia-cctv',
    html:
      'Traffic cameras (Georgia): ' +
      '<a href="https://511ga.org/" target="_blank" rel="noopener">511 Georgia</a>, ' +
      'Georgia Department of Transportation',
  },
  {
    key: 'madrid-cctv',
    html:
      // Opt-in: the camera list and positions are open data, the frames are the
      // city's own traffic images (see DATA_SOURCES.md).
      'Traffic cameras (Madrid, when enabled): ' +
      '<a href="https://datos.madrid.es/dataset/202088-0-trafico-camaras" target="_blank" rel="noopener">Ayuntamiento de Madrid</a> — ' +
      'datos.madrid.es, license ' +
      '<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>',
  },
  {
    key: 'illinois-cctv',
    html:
      // Opt-in: the layer's own licence adds ShareAlike to attribution (see
      // DATA_SOURCES.md); partner frames on other hosts are not proxied.
      'Traffic cameras (Illinois, when enabled): ' +
      '<a href="https://travelmidwest.com/" target="_blank" rel="noopener">Illinois DOT Gateway / Travel Midwest</a>, license ' +
      '<a href="https://creativecommons.org/licenses/by-sa/2.0/" target="_blank" rel="noopener">CC BY-SA 2.0</a>',
  },
  {
    key: 'florida-cctv',
    html:
      'Traffic cameras (Florida): FL511, Florida Department of Transportation. ' +
      'Individual, personal use only under the ' +
      '<a href="https://fl511.com/privacy#disclaimer" target="_blank" rel="noopener">FL511 terms</a>; ' +
      "any other use needs FDOT's express written consent",
  },
  {
    key: 'catalonia-cctv',
    html:
      'CCTV cameras &amp; frames (Catalonia): ' +
      '<a href="https://transit.gencat.cat/" target="_blank" rel="noopener">Servei Català de Trànsit</a> ' +
      '(Llicència oberta d’ús d’informació - Catalunya); some cameras are supplied by partners ' +
      '(Ajuntament de Barcelona, Ajuntament de Terrassa), each named in the CCTV panel',
  },
  {
    key: 'kingcounty-cctv',
    html:
      'CCTV cameras &amp; frames (King County, WA): King County Road Services — ' +
      '<a href="https://kingcounty.gov/en/dept/local-services/roads" target="_blank" rel="noopener">kingcounty.gov</a>, ' +
      'per the ' +
      '<a href="https://kingcounty.gov/en/dept/kcit/data-information-services/gis-center/about/terms-conditions-copyrights" target="_blank" rel="noopener">KCGIS Center terms</a>. ' +
      'Partner-city cameras hosted on the county image handler (e.g. Newcastle) name their owner in the CCTV panel.',
  },
  {
    key: 'hk-cctv',
    html:
      'Traffic snapshot cameras (Hong Kong): ' +
      '<a href="https://data.gov.hk/en-data/dataset/hk-td-tis_2-traffic-snapshot-images" target="_blank" rel="noopener">Transport Department / DATA.GOV.HK</a> ' +
      '(<a href="https://data.gov.hk/en/terms-and-conditions" target="_blank" rel="noopener">Terms of Use</a> — attribution required)',
  },
  {
    key: 'vegvesen-cctv',
    html:
      'Road cameras (Norway): contains data under the ' +
      '<a href="https://data.norge.no/nlod/en/2.0" target="_blank" rel="noopener">Norwegian licence for Open Government data (NLOD)</a> ' +
      'distributed by Statens vegvesen · camera ground heights © ' +
      '<a href="https://kartverket.no/en/api-and-data/terrengdata" target="_blank" rel="noopener">Kartverket</a> ' +
      '(<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>); ' +
      'modified: heights over water set to 0 m and rounded to 0.1 m',
  },
  {
    key: 'nyc-cctv',
    html:
      'CCTV cameras &amp; frames (New York City, when enabled): ' +
      '<a href="https://webcams.nyctmc.org/" target="_blank" rel="noopener">NYC DOT Traffic Management Center</a>. ' +
      NYC_DOT_DISCLAIMER,
  },
  {
    key: 'toronto-cctv',
    html:
      'Traffic cameras (Toronto): contains information licensed under the ' +
      '<a href="https://www.toronto.ca/city-government/data-research-maps/open-data/open-data-licence/" target="_blank" rel="noopener">Open Government Licence – Toronto</a>',
  },
  {
    key: 'camera-advisories',
    html:
      'Camera security advisories: ' +
      '<a href="https://www.cisa.gov/topics/industrial-control-systems" target="_blank" rel="noopener">CISA</a> ICS advisories (TLP:WHITE, US Government work) and ' +
      '<a href="https://nvd.nist.gov/" target="_blank" rel="noopener">NVD</a> CVE records. Published metadata only — no camera was contacted, and no installed firmware was observed',
  },
  {
    key: 'mapillary',
    html: 'Street Level: imagery © <a href="https://www.mapillary.com" target="_blank" rel="noopener">Mapillary</a> contributors, <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener">CC BY-SA 4.0</a>',
  },
  {
    key: 'google-street-view',
    html: 'Street Level: Street View imagery © <a href="https://www.google.com/streetview/" target="_blank" rel="noopener">Google</a>',
  },
  {
    key: 'kartaview',
    html: 'Street Level: imagery © <a href="https://kartaview.org" target="_blank" rel="noopener">KartaView</a> contributors, <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener">CC BY-SA 4.0</a>',
  },
  {
    key: 'panoramax',
    html: 'Street Level: imagery © <a href="https://panoramax.fr" target="_blank" rel="noopener">Panoramax</a> contributors, licence per picture',
  },
  {
    key: 'gbfs',
    html:
      'Bikeshare availability: GBFS operator feeds ' +
      '(e.g. Austin BCycle; Bike Share Toronto, operated by the Toronto Parking Authority; Bike Itaú and Tembici Bogotá, operated by Tembici; ' +
      'Bicing, Barcelona City Council (B:SM); AMBici, Àrea Metropolitana de Barcelona, operated by nextbike; ' +
      'BiciMAD, <a href="https://www.emtmadrid.es" target="_blank" rel="noopener">Powered by EMT de Madrid</a>; ' +
      'Bizi Zaragoza; BIKI, AUVASA (Valladolid); BiciCoruña; Dbizi (Donostia-San Sebastián); ' +
      'Bilbao Bizi, Bilbao City Council; BicinRivas, Rivas-Vaciamadrid City Council)',
  },
  {
    key: 'urbansharing-gbfs',
    html:
      'City bikes (Norway): contains data under the ' +
      '<a href="https://data.norge.no/nlod/en/2.0" target="_blank" rel="noopener">Norwegian licence for Open Government data (NLOD)</a> ' +
      'made available by Oslo Bysykkel, Bergen Bysykkel and Trondheim Bysykkel',
  },
  {
    key: 'entur-mobility-gbfs',
    html:
      'City bikes (Stavanger, Skien/Porsgrunn): contains data under the ' +
      '<a href="https://data.norge.no/nlod/en/2.0" target="_blank" rel="noopener">Norwegian licence for Open Government data (NLOD)</a> ' +
      'made available by Entur (Kolumbus Bysykkel, Farte Bysykkel)',
  },
  {
    key: 'jcdecaux-gbfs',
    html:
      'City bikes (Lillestrøm, Valencia, Seville): Bysykkel Lillestrøm, Valenbisi, Sevici, JCDecaux — ' +
      '<a href="https://developer.jcdecaux.com/files/Open-Licence-fr.pdf" target="_blank" rel="noopener">Licence Ouverte</a>',
  },
  {
    key: 'osrm-routing',
    // The service asks for its attribution to carry a "fix the map" link, so
    // a reader who spots a wrong turn can go and correct the data it came from.
    html:
      'Routing (voice routes and Directions): OSRM on the FOSSGIS servers — ' +
      '<a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noopener">routing.openstreetmap.de</a> · ' +
      '<a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener">fix the map</a>',
  },
  {
    key: 'gtfs-rt',
    html: 'Transit vehicles: operator GTFS-Realtime feeds (each operator is credited below when its vehicles are shown)',
  },
  {
    key: 'sncf-rail',
    html:
      'Station departures: ' +
      '<a href="https://transport.data.gouv.fr/datasets/horaires-sncf" target="_blank" rel="noopener">SNCF — horaires et temps réel</a> ' +
      '(<a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noopener">ODbL 1.0</a>)',
  },
  {
    key: 'radio-browser',
    html:
      'Internet-radio station directory: ' +
      '<a href="https://www.radio-browser.info/" target="_blank" rel="noopener">Radio Browser</a> ' +
      '(public domain; audio delivered directly by each broadcaster)',
  },
  {
    key: 'reearth-terrain',
    html:
      'Terrain (keyless globe stacks): ' +
      '<a href="https://terrain.reearth.land" target="_blank" rel="noopener">Re:Earth Terrain</a> / ' +
      'Mapterhorn (CC BY 4.0) / EGM2008 (NGA)',
  },
  {
    key: 'rainviewer',
    html: 'Global rain radar: <a href="https://www.rainviewer.com" target="_blank" rel="noopener">RainViewer</a>',
  },
  {
    key: 'weather-noaa',
    html: 'Observed weather: <a href="https://nowcoast.noaa.gov/" target="_blank" rel="noopener">NOAA nowCOAST</a> · NWS/OAR MRMS radar; NESDIS GOES and global satellite partners. <a href="https://oceanservice.noaa.gov/disclaimer.html" target="_blank" rel="noopener">Source disclaimer</a>.',
  },
  {
    key: 'radiation-networks',
    html:
      'Ambient dose rate: <a href="https://odlinfo.bfs.de/ODL/EN/service/data-interface/data-interface.html" target="_blank" rel="noopener">BfS ODL</a> ' +
      '(Bundesamt für Strahlenschutz, Germany) · ' +
      '<a href="https://open.canada.ca/data/en/dataset/f0d1c3a9-cf78-4b07-af55-9e8d4303449e" target="_blank" rel="noopener">Health Canada FPSN</a> ' +
      '(Open Government Licence – Canada) · <a href="https://safecast.org/data/" target="_blank" rel="noopener">Safecast</a> ' +
      '(CC0; counts converted to an approximate dose rate) · ' +
      '<a href="https://radmon.org/" target="_blank" rel="noopener">radmon.org</a> ' +
      "(volunteer Geiger stations, counts scaled by each owner's published factor) · " +
      '<a href="https://www.uradmonitor.com/" target="_blank" rel="noopener">uRADMonitor</a> ' +
      '(CC BY 4.0; only the units of one account, omitted when its keys are unset) · ' +
      '<a href="https://wostrahlung.de/" target="_blank" rel="noopener">wostrahlung.de</a> ' +
      '(Europe and the United States; relays STUK/Ilmatieteen laitos, FANC TELERAD, CSN REA, EPA Ireland, SÚJB MonRaS, PAA, SSM, SHMÚ, APA RADNET, ENSI MADUK / NAZ NADAM, Strahlenfrühwarnsystem AT (BMLUK) and EPA RadNet, and each reading names its upstream operator). ' +
      'A reading is a station measurement, not a personal dose or an emergency warning.',
  },
  {
    key: 'radiation-space',
    html: 'Space radiation: <a href="https://www.swpc.noaa.gov/" target="_blank" rel="noopener">NOAA SWPC</a> · GOES integral proton flux (≥10 MeV) and the planetary K index. Space-weather conditions, not a health forecast.',
  },
  {
    key: 'space-weather',
    html: 'Space weather: <a href="https://www.swpc.noaa.gov/" target="_blank" rel="noopener">NOAA SWPC</a> · GOES X-ray flares (7-day log), planetary K index (1-minute estimate and 3-hourly series) and the OVATION aurora forecast grid. A forecast probability, not an observation of the sky over you.',
  },
  {
    key: 'global-fishing-watch',
    html: 'Fishing effort: <a href="https://globalfishingwatch.org/" target="_blank" rel="noopener">Global Fishing Watch</a> · apparent fishing hours from AIS, aggregated per 0.1° cell (CC BY-NC 4.0). A cell is a modelled density over a square, not a vessel position.',
  },
  {
    key: 'weather-cyclones',
    html: 'Cyclone advisories: <a href="https://www.nhc.noaa.gov/" target="_blank" rel="noopener">NOAA/NWS NHC / CPHC</a> · Atlantic and eastern/central North Pacific. Forecast center uncertainty, not storm size.',
  },
  {
    key: 'weather-lightning',
    html: 'Lightning density: NOAA/NWS nowCOAST · derived from Vaisala NLDN/GLD360. <a href="https://ocean.weather.gov/lightning/lightning_pdd.php" target="_blank" rel="noopener">Public derived density product</a>, not raw detections.',
  },
  {
    key: 'wind-gfs',
    html:
      'Wind: resampled NOAA Global Forecast System (GFS) 10 m wind via ' +
      '<a href="https://registry.opendata.aws/noaa-gfs-bdp-pds/" target="_blank" rel="noopener">NOAA Open Data on AWS</a> ' +
      '(U.S. public domain; forecast, not observations)',
  },
  {
    key: 'ecmwf-ifs',
    html:
      'This service is based on data and products of the European Centre for Medium-Range Weather Forecasts (ECMWF). ' +
      '<a href="https://www.ecmwf.int/en/forecasts/datasets/open-data" target="_blank" rel="noopener">ECMWF Open Data</a> · ' +
      '<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>. ' +
      'Modified: resampled 10 m IFS forecast vectors and animated display. ' +
      'ECMWF does not accept any liability whatsoever for any error or omission in the data, their availability, or for any loss or damage arising from their use.',
  },
  // ── Bundled snapshots ───────────────────────────────────────────
  {
    key: 'sky-background',
    html:
      'Stars: <a href="https://cdsarc.cds.unistra.fr/viz-bin/cat/V/50" target="_blank" rel="noopener">Yale Bright Star Catalogue</a> ' +
      '(Hoffleit &amp; Warren, via CDS). Milky Way: <a href="https://www.eso.org/public/images/eso0932a/" target="_blank" rel="noopener">ESO/S. Brunier</a> ' +
      '(<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>; stars removed, blurred and reprojected)',
  },
  {
    key: 'dams',
    html: 'Dams: Open Infrastructure Map',
  },
  {
    key: 'firms',
    html:
      'Active fires: NASA FIRMS — we acknowledge the use of data and/or imagery ' +
      'from NASA’s Fire Information for Resource Management System ' +
      '(<a href="https://earthdata.nasa.gov/firms" target="_blank" rel="noopener">earthdata.nasa.gov/firms</a>), ' +
      'part of NASA’s Earth Observing System Data and Information System (EOSDIS)',
  },
  {
    key: 's2-ghostmaps',
    html:
      'S2 GhostMaps intel products: S2 Underground © by S2A1, ' +
      '<a href="https://github.com/s2underground/GhostMaps" target="_blank" rel="noopener">github.com/s2underground/GhostMaps</a>, ' +
      'licensed under <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noopener">CC BY-NC-SA 4.0</a>. ' +
      'Shown as published; reports are S2 assessments, not verified fact.',
  },
  {
    key: 'drivebc-cctv',
    html:
      'CCTV cameras &amp; frames (British Columbia): ' +
      '<a href="https://www.drivebc.ca/" target="_blank" rel="noopener">DriveBC</a>. ' +
      'Contains information licensed under the ' +
      '<a href="https://www2.gov.bc.ca/gov/content/data/open-data/open-government-licence-bc" target="_blank" rel="noopener">Open Government Licence – British Columbia</a>. ' +
      'Some cameras are supplied by partners (TransLink, the City of Vancouver, the City of Surrey, Parks Canada and others); each names its provider in the CCTV panel.',
  },
  {
    key: 'wsdot-cctv',
    html:
      'CCTV cameras &amp; frames (Washington State): ' +
      '<a href="https://wsdot.wa.gov/" target="_blank" rel="noopener">Washington State Department of Transportation</a> ' +
      '(<a href="https://wsdot.com/travel/real-time/cameras" target="_blank" rel="noopener">Travel Center</a>), ' +
      'used per the ' +
      '<a href="https://wsdot.wa.gov/about/policies/travel-information-disclaimer" target="_blank" rel="noopener">WSDOT travel information disclaimer</a> ' +
      '(low-volume public feed; catalog cached, frames proxied on demand)',
  },
  {
    key: 'tallinn-cctv',
    html:
      'CCTV cameras &amp; frames (Tallinn): City of Tallinn — ' +
      '<a href="https://ristmikud.tallinn.ee/" target="_blank" rel="noopener">ristmikud.tallinn.ee</a> (courtesy)',
  },
  {
    key: 'tarktee-cctv',
    html:
      'CCTV cameras &amp; frames (Estonia road weather): Transpordiamet / Tarktee — ' +
      '<a href="https://tarktee.transpordiamet.ee/" target="_blank" rel="noopener">tarktee.transpordiamet.ee</a> (courtesy)',
  },
  {
    key: 'warendorf-cctv',
    html: 'Webcam (Warendorf): <a href="https://www.warendorf.de/" target="_blank" rel="noopener">Stadt Warendorf</a> (courtesy)',
  },
  {
    key: 'nsw-cctv',
    html:
      'CCTV cameras &amp; frames (New South Wales): ' +
      '<a href="https://www.livetraffic.com/" target="_blank" rel="noopener">Live Traffic NSW</a> — Transport for NSW ' +
      '(<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>)',
  },
  {
    key: 'telegeography',
    html:
      'Submarine cables: © TeleGeography — ' +
      '<a href="https://www.submarinecablemap.com" target="_blank" rel="noopener">submarinecablemap.com</a> ' +
      '(CC BY-NC-SA 3.0 — NonCommercial)',
  },
];

/**
 * Conditional credits — registered via `registerDynamicCredit` only when the
 * corresponding capability actually activates (deliberately NOT part of
 * DATA_CREDITS, which is always-on). TomTom terms require attribution when
 * their flow data is displayed; keyless installs never show it, so the
 * credit only appears once live traffic-flow mode activates.
 * @type {{ key: string, html: string }}
 */
export const TOMTOM_CREDIT = {
  key: 'tomtom',
  html:
    'Traffic flow data © ' +
    '<a href="https://www.tomtom.com" target="_blank" rel="noopener">TomTom</a>',
};

/** Registered when the first Natural Earth region or state/province outline
 * resolves (public domain — no attribution required; credited as a courtesy). */
export const NATURAL_EARTH_CREDIT = {
  key: 'natural-earth',
  html:
    'Country, state/province and physical region boundaries from ' +
    '<a href="https://www.naturalearthdata.com" target="_blank" rel="noopener">Natural Earth</a> (public domain)',
};

/** Registered when the first bundled US county or place outline resolves
 * (public domain — credited as a courtesy). */
export const US_CENSUS_CREDIT = {
  key: 'us-census-counties',
  html:
    'US county and place boundaries from the ' +
    '<a href="https://www.census.gov/geographies/mapping-files/time-series/geo/cartographic-boundary.html" target="_blank" rel="noopener">U.S. Census Bureau</a> (public domain)',
};

/** Registered when the first bundled Who's On First neighborhood outline
 * resolves. The link leads to the pack's per-source credits and licences and
 * says how the boundaries were modified. */
export const WOF_CREDIT = {
  key: 'wof-neighborhoods',
  html:
    'Neighborhood boundaries: ' +
    '<a href="https://whosonfirst.org/docs/licenses/" target="_blank" rel="noopener">Who\'s On First</a> and contributors, simplified (' +
    '<a href="https://github.com/bilawalsidhu/gods-eye-view/blob/main/src/data/local_data/wof_neighborhoods/ATTRIBUTION.md" target="_blank" rel="noopener">sources and licences</a>)',
};

/**
 * Per-feed transit credit, registered the first time that feed's vehicles
 * render (see `src/data/transitFeeds.js` for the license of each).
 * @param {{ id: string, attribution: string, license: string, licenseUrl: string }} feed
 * @returns {{ key: string, html: string }}
 */
export function transitFeedCredit(feed) {
  const escape = (text) =>
    String(text)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  return {
    key: `transit-${feed.id}`,
    html:
      `Transit (${escape(feed.attribution)}): ` +
      `<a href="${escape(feed.licenseUrl)}" target="_blank" rel="noopener">${escape(feed.license)}</a>`,
  };
}

/** Registered when the Bhote Koshi event reconstruction activates. */
export const BHOTE_KOSHI_CREDIT = {
  key: 'bhote-koshi-2026',
  html:
    'Bhote Koshi 2026 event imagery and derived reconstruction: ' +
    '<a href="https://vantor.com/company/open-data-program" target="_blank" rel="noopener">Vantor Open Data</a> ' +
    'and <a href="https://github.com/geo-pera/bhotekoshi-2026-reconstruction" target="_blank" rel="noopener">GeoPera</a> ' +
    '(CC BY-NC 4.0); terrain © Re:Earth / Mapterhorn (CC BY 4.0)',
};

/** Registered when the scene-friendly Nepal incident locator activates. */
export const BHOTE_KOSHI_LOCATOR_CREDIT = {
  key: 'bhote-koshi-locator',
  html:
    'Flood corridor derived from the ' +
    '<a href="https://github.com/geo-pera/bhotekoshi-2026-reconstruction/blob/main/vectors/river_centerline.geojson" target="_blank" rel="noopener">GeoPera river centerline</a> ' +
    '(CC BY-NC 4.0)',
};

/** @type {Set<string>} Keys of dynamic credits already registered this session. */
const _dynamicCreditKeys = new Set();

/**
 * Register a conditional credit at the moment its data source activates.
 * Idempotent per `credit.key`; lands in the same "Data attribution" popover
 * as the static credits (showOnScreen=false).
 * @param {Cesium.Viewer} viewer — the initialized Cesium viewer
 * @param {{ key: string, html: string }} credit — e.g. `TOMTOM_CREDIT`
 * @returns {boolean} True when the credit is (now) registered.
 */
export function registerDynamicCredit(viewer, credit) {
  const creditDisplay = viewer?.creditDisplay;
  if (!creditDisplay || typeof creditDisplay.addStaticCredit !== 'function') {
    return false;
  }
  if (!credit?.key || !credit?.html) return false;
  if (_dynamicCreditKeys.has(credit.key)) return true;
  creditDisplay.addStaticCredit(new Cesium.Credit(credit.html, false));
  _dynamicCreditKeys.add(credit.key);
  return true;
}

/**
 * Register every per-layer data credit into the viewer's credit display.
 * Idempotent: safe to call once at init. Credits are static and always
 * present in the "Data attribution" popover.
 * @param {Cesium.Viewer} viewer — the initialized Cesium viewer
 */
export function registerDataCredits(viewer, credits = DATA_CREDITS) {
  const creditDisplay = viewer?.creditDisplay;
  if (!creditDisplay || typeof creditDisplay.addStaticCredit !== 'function') {
    return;
  }
  for (const { html } of credits) {
    // showOnScreen=false → lives in the expandable "Data attribution" popover,
    // not the on-globe credit line.
    creditDisplay.addStaticCredit(new Cesium.Credit(html, false));
  }
}
