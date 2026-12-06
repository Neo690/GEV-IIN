import { createStandaloneApplication } from './standalone/application.js';
import { applyDegradedControls } from './app/degradedMode.js';
import { guardStartup } from './app/startupGuard.js';
import { describeError } from './standalone/errors.js';
import { installInAppApi } from './data/inAppApi.js';
import { photonEndpointSetting } from './keylessGeocoder.js';
import { t } from './i18n/index.js';
import { setSplitFlapText } from './splitFlap.js';

// PHOTON_URL: undefined when unset (public default), empty disables, else a URL.
const photonSetting = import.meta.env.PHOTON_URL;

// The module graph is alive: the classic watchdog in index.html stands down.
// A second mark, `ready`, says every phase settled; the watchdog treats a boot
// that is still only `started` 30 s in as a cover nobody lifted.
document.documentElement.dataset.boot = 'started';

// Inside a mobile shell (the APK's asset origin or the iOS loopback origin)
// the page answers the routes whose logic it already carries; outside them this
// is a no-op. Installed before anything can fetch.
installInAppApi();

const pageParams = new URLSearchParams(location.search);
const qaMode = pageParams.get('qa') === '1';
const application = createStandaloneApplication({
  googleApiKey: import.meta.env.GOOGLE_MAPS_API_KEY,
  cesiumToken: import.meta.env.CESIUM_ION_TOKEN,
  geospatial:
    photonSetting == null
      ? {}
      : { endpoints: { photon: photonEndpointSetting(photonSetting) } },
  // `?qa=1` also enables the QA layer-registration hooks in a production
  // preview; the module bridge itself is installed by app/tools.js.
  allowQaRegistration: import.meta.env.DEV || qaMode,
  // `?qaStall=<phase>` parks one startup phase forever so the 30 s guard can be
  // driven in a browser (scripts/qa-device-sweep.mjs). Nothing in the UI sets
  // it, and without the parameter it is null.
  stallPhase: pageParams.get('qaStall'),
});

const loadingScreen = document.getElementById('loading-screen');
const loaderStatus = loadingScreen?.querySelector('.loader-status');

application.subscribe?.((state) => {
  if (state.status === 'ready') document.documentElement.dataset.boot = 'ready';
});

application.start().catch((error) => {
  // The cover carries this failure itself; the watchdog must not replace the
  // message with "the map did not finish starting".
  document.documentElement.dataset.boot = 'failed';
  console.error("God's Eye View initialization failed:", error);
  if (!loaderStatus) return;
  loaderStatus.textContent = t('Error: {message}', {
    message: describeError(error),
  });
  loaderStatus.style.color = '#ff4444';
});

// A startup that stalls must say where and let the operator in, rather than
// leaving the cover up over a console that is already built.
const globalLoadingStatus = document.getElementById('global-loading-status');
const globalLoadingLabel = document.getElementById('global-loading-label');
const globalLoadingDetail = document.getElementById('global-loading-detail');
const globalLoadingActions = document.getElementById('global-loading-actions');

// A stall notice is not a message to wait out: it stays until the operator
// acts, so it carries the two actions that end it.
document
  .getElementById('global-loading-reload')
  ?.addEventListener('click', () => globalThis.location?.reload());
document
  .getElementById('global-loading-dismiss')
  ?.addEventListener('click', () => {
    // The shell owns the banner once it exists; before it does, hiding the
    // elements is all there is to hide (see the fallback below).
    const shell = application.getComponents()?.controls?.styleManager;
    if (typeof shell?.clearGlobalStatusNotice === 'function') {
      shell.clearGlobalStatusNotice();
      return;
    }
    if (globalLoadingStatus) globalLoadingStatus.hidden = true;
    if (globalLoadingActions) globalLoadingActions.hidden = true;
  });

guardStartup({
  application,
  cover: loadingScreen,
  status: loaderStatus,
  // A stall is shown where every other status is: the banner. Once the shell is
  // up it owns that banner — it recomputes its text, visibility and `data-state`
  // on every tick — so the sentence goes through the shell's persistent notice,
  // which outranks the loading summary. A stall in a phase that never built the
  // shell falls back to the elements themselves, which nothing else drives yet.
  // `missing` is every phase the stall left unbuilt: their controls are in the
  // markup already, so they are turned off rather than left to answer nothing.
  notify: (message, { missing = [] } = {}) => {
    applyDegradedControls({ missing });
    const shell = application.getComponents()?.controls?.styleManager;
    if (typeof shell?.showGlobalStatusNotice === 'function') {
      shell.showGlobalStatusNotice(message, { actions: true });
      return;
    }
    if (!globalLoadingStatus || !globalLoadingLabel) return;
    setSplitFlapText(globalLoadingLabel, message, { immediate: true });
    if (globalLoadingDetail) globalLoadingDetail.textContent = '';
    globalLoadingStatus.hidden = false;
    if (globalLoadingActions) globalLoadingActions.hidden = false;
  },
});

export { application };
